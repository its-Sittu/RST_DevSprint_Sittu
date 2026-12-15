using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api")]
[Authorize(Roles = "Administrator,Examiner")]
public class ProctoringController : ControllerBase
{
    private readonly AppDbContext _db;

    public ProctoringController(AppDbContext db)
    {
        _db = db;
    }

    [HttpGet("monitoring/logs")]
    public async Task<IActionResult> GetMonitoringLogs([FromQuery] int? examId, [FromQuery] int? attemptId, [FromQuery] string? eventType)
    {
        var userId = User.GetUserId();
        var isAdmin = User.IsInRole(UserRoles.Administrator);

        var query = _db.ProctorEvents
            .Include(e => e.Attempt!)
                .ThenInclude(a => a.Student)
            .Include(e => e.Attempt!)
                .ThenInclude(a => a.Exam)
            .AsQueryable();

        if (!isAdmin)
        {
            query = query.Where(e => e.Attempt != null && e.Attempt.Exam != null && e.Attempt.Exam.CreatedByUserId == userId);
        }

        if (examId.HasValue) query = query.Where(e => e.Attempt != null && e.Attempt.ExamId == examId.Value);
        if (attemptId.HasValue) query = query.Where(e => e.AttemptId == attemptId.Value);
        if (!string.IsNullOrWhiteSpace(eventType)) query = query.Where(e => e.EventType == eventType);

        var logs = await query
            .OrderByDescending(e => e.TimestampUtc)
            .Take(200)
            .Select(e => new
            {
                e.Id,
                e.AttemptId,
                AttemptStatus = e.Attempt != null ? e.Attempt.Status : "",
                ExamId = e.Attempt != null ? e.Attempt.ExamId : 0,
                ExamTitle = e.Attempt != null && e.Attempt.Exam != null ? e.Attempt.Exam.Title : "",
                StudentId = e.Attempt != null ? e.Attempt.StudentId : 0,
                StudentName = e.Attempt != null && e.Attempt.Student != null ? e.Attempt.Student.FullName : "",
                RollNo = e.Attempt != null && e.Attempt.Student != null ? e.Attempt.Student.RollOrEmployeeId : "",
                e.EventType,
                e.Category,
                e.Severity,
                e.RiskDelta,
                e.Description,
                e.WarningDisplayed,
                e.TimestampUtc
            })
            .ToListAsync();

        return Ok(logs);
    }

    [HttpGet("proctoring/attempts")]
    public async Task<IActionResult> GetAttempts()
    {
        var userId = User.GetUserId();
        var isAdmin = User.IsInRole(UserRoles.Administrator);

        var query = _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events)
            .AsQueryable();

        if (!isAdmin)
        {
            query = query.Where(a => a.Exam != null && a.Exam.CreatedByUserId == userId);
        }

        var list = await query
            .OrderByDescending(a => a.StartedAtUtc)
            .ToListAsync();

        return Ok(list.Select(a =>
        {
            var latest = a.Events.OrderByDescending(e => e.TimestampUtc).FirstOrDefault();
            return ProctorEngine.ToSummary(
                a,
                a.Exam?.Title ?? "Exam",
                a.Events.Count(e => e.Category != "ProctorAction"),
                latest is null ? null : $"{latest.EventType}: {latest.Description}"
            );
        }));
    }

    [HttpGet("proctoring/attempts/{id:int}/report")]
    public async Task<IActionResult> GetIntegrityReport(int id)
    {
        var attempt = await _db.ExamAttempts
            .Include(a => a.Student)
            .Include(a => a.Exam!)
                .ThenInclude(e => e.ExamQuestions)
                .ThenInclude(eq => eq.Question)
            .Include(a => a.Events)
            .FirstOrDefaultAsync(a => a.Id == id);

        if (attempt is null) return NotFound();

        if (!User.IsInRole(UserRoles.Administrator) && attempt.Exam?.CreatedByUserId != User.GetUserId())
        {
            return Forbid();
        }

        var orderedEvents = attempt.Events.OrderBy(e => e.TimestampUtc).ToList();
        var runningRisk = 0;
        var timeline = orderedEvents.Select(e =>
        {
            runningRisk = Math.Clamp(runningRisk + e.RiskDelta, 0, 100);
            return new ProctorAlertDto(
                e.Id,
                attempt.Id,
                attempt.Student?.FullName ?? "Student",
                attempt.Student?.RollOrEmployeeId ?? "",
                e.EventType,
                e.Category,
                e.Severity,
                e.RiskDelta,
                runningRisk,
                Math.Clamp(100 - runningRisk, 0, 100),
                e.Description,
                e.SnapshotBase64,
                e.TimestampUtc
            );
        }).ToList();

        var breakdown = orderedEvents
            .GroupBy(e => e.Category)
            .Select(g => new CategoryBreakdownDto(g.Key, g.Count(), g.Sum(x => x.RiskDelta)))
            .OrderByDescending(c => c.TotalRiskAdded)
            .ToList();

        var highCount = orderedEvents.Count(e => e.Severity == "High");
        var (verdict, verdictSummary) = ProctorEngine.EvaluateVerdict(attempt.RiskScore, highCount);

        var answersMap = ProctorEngine.ParseAnswers(attempt.AnswersJson);
        var answerReviews = (attempt.Exam?.ExamQuestions ?? new())
            .OrderBy(eq => eq.OrderIndex)
            .Where(eq => eq.Question is not null)
            .Select(eq =>
            {
                var q = eq.Question!;
                answersMap.TryGetValue(q.Id, out var studentAns);
                var isCorrect = string.Equals(studentAns?.Trim(), q.CorrectOption.Trim(), StringComparison.OrdinalIgnoreCase);
                return new AnswerReviewDto(q.Id, eq.OrderIndex, q.Prompt, q.Marks, studentAns, q.CorrectOption, isCorrect);
            })
            .ToList();

        var latest = orderedEvents.LastOrDefault();
        var summary = ProctorEngine.ToSummary(
            attempt,
            attempt.Exam?.Title ?? "Exam",
            orderedEvents.Count(e => e.Category != "ProctorAction"),
            latest is null ? null : $"{latest.EventType}: {latest.Description}"
        );

        return Ok(new IntegrityReportDto(summary, verdict, verdictSummary, breakdown, timeline, answerReviews));
    }
}
