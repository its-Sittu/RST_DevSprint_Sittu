using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Hubs;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api/student")]
[Authorize(Roles = UserRoles.Student)]
public class StudentExamsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly ExamLifecycleService _lifecycle;
    private readonly IHubContext<ProctorHub> _hub;

    public StudentExamsController(AppDbContext db, ExamLifecycleService lifecycle, IHubContext<ProctorHub> hub)
    {
        _db = db;
        _lifecycle = lifecycle;
        _hub = hub;
    }

    [HttpGet("exams")]
    public async Task<IActionResult> GetAssignedExams()
    {
        var studentId = User.GetUserId();
        var student = await _db.Users.FindAsync(studentId);
        if (student is null || !student.IsActive) return Unauthorized();

        var nowUtc = DateTime.UtcNow;

        var exams = await _db.Exams
            .Include(e => e.Subject)
            .Include(e => e.ExamQuestions)
            .Include(e => e.Assignments)
            .Where(e => e.IsPublished &&
                        e.Assignments.Any(a =>
                            a.StudentId == studentId ||
                            (student.StudentGroup != null && a.StudentGroup == student.StudentGroup)))
            .OrderBy(e => e.ScheduledStartUtc)
            .ToListAsync();

        var attempts = await _db.ExamAttempts
            .Where(a => a.StudentId == studentId)
            .ToListAsync();

        // Enforce server-side auto-expiry on any open attempts before returning
        foreach (var att in attempts.Where(a => !ProctorEngine.IsFinalStatus(a.Status)))
        {
            var exam = exams.FirstOrDefault(e => e.Id == att.ExamId);
            if (exam is not null) att.Exam = exam;
            await _lifecycle.CheckAndExpireIfNeededAsync(_db, att);
        }

        var result = exams.Select(e =>
        {
            var attempt = attempts.FirstOrDefault(a => a.ExamId == e.Id);
            var windowState = nowUtc < e.ScheduledStartUtc
                ? "Upcoming"
                : nowUtc >= e.ScheduledEndUtc
                    ? "Ended"
                    : "Open";

            return new
            {
                e.Id,
                e.Title,
                e.Description,
                e.Instructions,
                SubjectName = e.Subject?.Name ?? "",
                SubjectCode = e.Subject?.Code ?? "",
                e.TotalMarks,
                e.PassingMarks,
                QuestionCount = e.ExamQuestions.Count,
                e.ScheduledStartUtc,
                e.ScheduledEndUtc,
                e.DurationMinutes,
                e.ResultsPublished,
                WindowState = windowState,
                Attempt = attempt is null ? null : new
                {
                    attempt.Id,
                    attempt.Status,
                    attempt.StartedAtUtc,
                    attempt.EffectiveEndUtc,
                    attempt.EndedAtUtc,
                    attempt.TrustScore,
                    MarksObtained = e.ResultsPublished ? attempt.MarksObtained : null,
                    TotalMarks = e.ResultsPublished ? attempt.TotalMarks : null,
                    Percentage = e.ResultsPublished ? attempt.Percentage : null,
                    Passed = e.ResultsPublished ? attempt.Passed : null
                }
            };
        });

        return Ok(new { serverUtcNow = nowUtc, exams = result });
    }

    [HttpPost("exams/{examId:int}/start")]
    public async Task<IActionResult> StartOrResumeExam(int examId)
    {
        var studentId = User.GetUserId();
        var student = await _db.Users.FindAsync(studentId);
        if (student is null || !student.IsActive) return Unauthorized();

        var exam = await _db.Exams
            .Include(e => e.Subject)
            .Include(e => e.Assignments)
            .Include(e => e.ExamQuestions)
                .ThenInclude(eq => eq.Question)
            .FirstOrDefaultAsync(e => e.Id == examId);

        if (exam is null || !exam.IsPublished)
        {
            return NotFound(new { error = "Examination not found or not published." });
        }

        var isAssigned = exam.Assignments.Any(a =>
            a.StudentId == studentId ||
            (!string.IsNullOrWhiteSpace(student.StudentGroup) && a.StudentGroup == student.StudentGroup));

        if (!isAssigned)
        {
            return StatusCode(403, new { error = "You are not assigned to this examination." });
        }

        var nowUtc = DateTime.UtcNow;

        if (nowUtc < exam.ScheduledStartUtc)
        {
            return StatusCode(403, new { error = "Examination is not available before the scheduled start time." });
        }

        var existing = await _db.ExamAttempts
            .Include(a => a.Events)
            .FirstOrDefaultAsync(a => a.ExamId == examId && a.StudentId == studentId);

        if (existing is not null)
        {
            existing.Exam = exam;
            existing.Student = student;

            if (await _lifecycle.CheckAndExpireIfNeededAsync(_db, existing) || ProctorEngine.IsFinalStatus(existing.Status))
            {
                return Conflict(new { error = $"Your attempt is already finalized ({existing.Status})." });
            }

            existing.LastHeartbeatUtc = nowUtc;
            await _db.SaveChangesAsync();

            return Ok(BuildAttemptPayload(exam, existing, nowUtc));
        }

        if (nowUtc >= exam.ScheduledEndUtc)
        {
            return StatusCode(403, new { error = "Scheduled examination window has already ended." });
        }

        var effectiveEndUtc = ProctorEngine.ComputeEffectiveEndUtc(exam, nowUtc);
        var attempt = new ExamAttempt
        {
            ExamId = exam.Id,
            StudentId = student.Id,
            Status = "InProgress",
            StartedAtUtc = nowUtc,
            EffectiveEndUtc = effectiveEndUtc,
            LastHeartbeatUtc = nowUtc
        };

        _db.ExamAttempts.Add(attempt);
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = student.Id,
            ActorEmail = student.Email,
            ActorRole = UserRoles.Student,
            Action = "AttemptStarted",
            Details = $"Student {student.FullName} started '{exam.Title}' (Effective end: {effectiveEndUtc:O}).",
            TimestampUtc = nowUtc
        });
        await _db.SaveChangesAsync();

        return Ok(BuildAttemptPayload(exam, attempt, nowUtc));
    }

    [HttpGet("attempts/{attemptId:int}")]
    public async Task<IActionResult> GetAttemptState(int attemptId)
    {
        var studentId = User.GetUserId();
        var attempt = await LoadOwnedAttemptAsync(attemptId, studentId);
        if (attempt is null) return NotFound();

        await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt);
        return Ok(BuildAttemptPayload(attempt.Exam!, attempt, DateTime.UtcNow));
    }

    [HttpPost("attempts/{attemptId:int}/answers")]
    public async Task<IActionResult> SaveAnswers(int attemptId, [FromBody] SaveAnswersRequest req)
    {
        var studentId = User.GetUserId();
        var attempt = await LoadOwnedAttemptAsync(attemptId, studentId);
        if (attempt is null) return NotFound();

        if (await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt))
        {
            return Conflict(new { error = "Examination time has expired and your attempt was auto-submitted.", status = attempt.Status });
        }

        if (ProctorEngine.IsFinalStatus(attempt.Status))
        {
            return Conflict(new { error = "Examination is already submitted.", status = attempt.Status });
        }

        if (attempt.Status == "Frozen")
        {
            return StatusCode(423, new { error = "Examination is currently paused by the proctor." });
        }

        attempt.AnswersJson = JsonSerializer.Serialize(req.Answers ?? new());
        attempt.LastHeartbeatUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(new { savedAtUtc = DateTime.UtcNow, serverUtcNow = DateTime.UtcNow });
    }

    [HttpPost("attempts/{attemptId:int}/submit")]
    public async Task<IActionResult> SubmitAttempt(int attemptId, [FromBody] SaveAnswersRequest req)
    {
        var studentId = User.GetUserId();
        var attempt = await LoadOwnedAttemptAsync(attemptId, studentId);
        if (attempt is null) return NotFound();

        if (ProctorEngine.IsFinalStatus(attempt.Status))
        {
            return Conflict(new { error = "Duplicate submission blocked. Examination was already finalized.", status = attempt.Status });
        }

        if (await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt))
        {
            return Ok(BuildFinalResponse(attempt));
        }

        if (req.Answers is not null)
        {
            attempt.AnswersJson = JsonSerializer.Serialize(req.Answers);
        }

        await _lifecycle.FinalizeAttemptAsync(_db, attempt, "Submitted", "Candidate manually submitted the examination.");
        return Ok(BuildFinalResponse(attempt));
    }

    [HttpPost("attempts/{attemptId:int}/events")]
    public async Task<IActionResult> RecordBrowserEvent(int attemptId, [FromBody] RecordBrowserEventRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.EventType))
        {
            return BadRequest(new { error = "EventType is required." });
        }

        var studentId = User.GetUserId();
        var attempt = await LoadOwnedAttemptAsync(attemptId, studentId);
        if (attempt is null) return NotFound();

        if (ProctorEngine.IsFinalStatus(attempt.Status) || await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt))
        {
            return Conflict(new { error = "Attempt is already finalized." });
        }

        var rule = ProctorEngine.ResolveRule(req.EventType);
        attempt.RiskScore = Math.Clamp(attempt.RiskScore + rule.RiskDelta, 0, 100);
        attempt.LastHeartbeatUtc = DateTime.UtcNow;

        if (!string.IsNullOrWhiteSpace(req.SnapshotBase64) && req.SnapshotBase64.Length < 250_000)
        {
            attempt.LatestThumbnail = req.SnapshotBase64;
        }

        var ev = new ProctorEvent
        {
            AttemptId = attempt.Id,
            EventType = req.EventType.Trim(),
            Category = rule.Category,
            Severity = rule.Severity,
            RiskDelta = rule.RiskDelta,
            Description = string.IsNullOrWhiteSpace(req.Description) ? req.EventType.Trim() : req.Description.Trim(),
            SnapshotBase64 = req.SnapshotBase64,
            WarningDisplayed = req.WarningDisplayed,
            TimestampUtc = DateTime.UtcNow
        };

        _db.ProctorEvents.Add(ev);
        await _db.SaveChangesAsync();

        var alertDto = new ProctorAlertDto(
            ev.Id,
            attempt.Id,
            attempt.Student?.FullName ?? "Student",
            attempt.Student?.RollOrEmployeeId ?? "",
            ev.EventType,
            ev.Category,
            ev.Severity,
            ev.RiskDelta,
            attempt.RiskScore,
            attempt.TrustScore,
            ev.Description,
            ev.SnapshotBase64,
            ev.TimestampUtc
        );

        await _hub.Clients.Group("Proctors").SendAsync("ReceiveProctorAlert", alertDto);

        return Ok(new
        {
            eventId = ev.Id,
            attemptId = attempt.Id,
            examId = attempt.ExamId,
            studentName = attempt.Student?.FullName,
            eventType = ev.EventType,
            warningDisplayed = ev.WarningDisplayed,
            riskScore = attempt.RiskScore,
            trustScore = attempt.TrustScore,
            timestampUtc = ev.TimestampUtc
        });
    }

    [HttpGet("results")]
    public async Task<IActionResult> GetMyPublishedResults()
    {
        var studentId = User.GetUserId();

        var results = await _db.ExamAttempts
            .Include(a => a.Exam!)
                .ThenInclude(e => e.Subject)
            .Where(a => a.StudentId == studentId &&
                        a.Exam != null &&
                        a.Exam.ResultsPublished &&
                        (a.Status == "Submitted" || a.Status == "AutoSubmitted" || a.Status == "ForceSubmitted"))
            .OrderByDescending(a => a.EndedAtUtc)
            .Select(a => new
            {
                AttemptId = a.Id,
                ExamId = a.ExamId,
                ExamTitle = a.Exam!.Title,
                SubjectName = a.Exam.Subject != null ? a.Exam.Subject.Name : "",
                a.Status,
                a.MarksObtained,
                a.TotalMarks,
                PassingMarks = a.Exam.PassingMarks,
                a.Percentage,
                a.Passed,
                a.TrustScore,
                a.StartedAtUtc,
                a.EndedAtUtc
            })
            .ToListAsync();

        return Ok(results);
    }

    private async Task<ExamAttempt?> LoadOwnedAttemptAsync(int attemptId, int studentId)
    {
        return await _db.ExamAttempts
            .Include(a => a.Student)
            .Include(a => a.Exam!)
                .ThenInclude(e => e.ExamQuestions)
                .ThenInclude(eq => eq.Question)
            .FirstOrDefaultAsync(a => a.Id == attemptId && a.StudentId == studentId);
    }

    private static object BuildAttemptPayload(Exam exam, ExamAttempt attempt, DateTime serverUtcNow)
    {
        // Strictly omit CorrectOption from student-facing payload!
        var questions = exam.ExamQuestions
            .OrderBy(eq => eq.OrderIndex)
            .Where(eq => eq.Question is not null)
            .Select(eq => new StudentQuestionDto(
                eq.Question!.Id,
                eq.OrderIndex,
                eq.Question.Prompt,
                eq.Question.OptionA,
                eq.Question.OptionB,
                eq.Question.OptionC,
                eq.Question.OptionD,
                eq.Question.Marks,
                eq.Question.Difficulty
            ))
            .ToList();

        return new
        {
            attemptId = attempt.Id,
            status = attempt.Status,
            riskScore = attempt.RiskScore,
            trustScore = attempt.TrustScore,
            startedAtUtc = attempt.StartedAtUtc,
            effectiveEndUtc = attempt.EffectiveEndUtc,
            endedAtUtc = attempt.EndedAtUtc,
            serverUtcNow,
            answers = ProctorEngine.ParseAnswers(attempt.AnswersJson),
            exam = new
            {
                exam.Id,
                exam.Title,
                exam.Description,
                exam.Instructions,
                exam.TotalMarks,
                exam.PassingMarks,
                exam.ScheduledStartUtc,
                exam.ScheduledEndUtc,
                exam.DurationMinutes,
                exam.ResultsPublished,
                questions
            }
        };
    }

    private static object BuildFinalResponse(ExamAttempt attempt)
    {
        var published = attempt.Exam?.ResultsPublished ?? false;
        return new
        {
            attemptId = attempt.Id,
            status = attempt.Status,
            trustScore = attempt.TrustScore,
            resultsPublished = published,
            marksObtained = published ? attempt.MarksObtained : null,
            totalMarks = published ? attempt.TotalMarks : null,
            percentage = published ? attempt.Percentage : null,
            passed = published ? attempt.Passed : null
        };
    }
}
