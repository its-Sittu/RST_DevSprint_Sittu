using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api/manage")]
[Authorize(Roles = "Administrator,Examiner")]
public class ExaminerExamsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IEmailService _email;

    public ExaminerExamsController(AppDbContext db, IEmailService email)
    {
        _db = db;
        _email = email;
    }

    [HttpGet("students")]
    public async Task<IActionResult> GetAssignableStudents()
    {
        var students = await _db.Users
            .Where(u => u.Role == UserRoles.Student && u.IsActive)
            .OrderBy(u => u.StudentGroup)
            .ThenBy(u => u.FullName)
            .Select(u => new
            {
                u.Id,
                u.FullName,
                u.Email,
                u.RollOrEmployeeId,
                u.StudentGroup
            })
            .ToListAsync();

        var groups = students
            .Where(s => !string.IsNullOrWhiteSpace(s.StudentGroup))
            .Select(s => s.StudentGroup!)
            .Distinct()
            .OrderBy(g => g)
            .ToList();

        return Ok(new { students, groups });
    }

    [HttpGet("exams")]
    public async Task<IActionResult> GetManagedExams()
    {
        var userId = User.GetUserId();
        var isAdmin = User.IsInRole(UserRoles.Administrator);

        var query = _db.Exams
            .Include(e => e.Subject)
            .Include(e => e.ExamQuestions)
            .Include(e => e.Assignments)
            .Include(e => e.Attempts)
            .AsQueryable();

        if (!isAdmin)
        {
            query = query.Where(e => e.CreatedByUserId == userId);
        }

        var exams = await query
            .OrderByDescending(e => e.CreatedAtUtc)
            .Select(e => new
            {
                e.Id,
                e.Title,
                e.Description,
                e.Instructions,
                e.SubjectId,
                SubjectName = e.Subject != null ? e.Subject.Name : "",
                e.TotalMarks,
                e.PassingMarks,
                e.UnansweredMarks,
                e.ScheduledStartUtc,
                e.ScheduledEndUtc,
                e.DurationMinutes,
                e.IsPublished,
                e.ResultsPublished,
                QuestionIds = e.ExamQuestions.OrderBy(eq => eq.OrderIndex).Select(eq => eq.QuestionId).ToList(),
                AssignedStudentIds = e.Assignments.Where(a => a.StudentId != null).Select(a => a.StudentId!.Value).ToList(),
                AssignedGroups = e.Assignments.Where(a => a.StudentGroup != null).Select(a => a.StudentGroup!).ToList(),
                AttemptCount = e.Attempts.Count,
                e.CreatedAtUtc
            })
            .ToListAsync();

        return Ok(exams);
    }

    [HttpPost("exams")]
    public async Task<IActionResult> CreateExam([FromBody] ExamConfigRequest req)
    {
        var validation = await ValidateExamRequestAsync(req);
        if (validation.Error is not null) return BadRequest(new { error = validation.Error });

        var exam = new Exam
        {
            Title = req.Title.Trim(),
            Description = req.Description?.Trim() ?? "",
            Instructions = req.Instructions?.Trim() ?? "",
            SubjectId = req.SubjectId,
            CreatedByUserId = User.GetUserId(),
            TotalMarks = validation.TotalMarks,
            PassingMarks = req.PassingMarks,
            UnansweredMarks = req.UnansweredMarks,
            ScheduledStartUtc = ToUtc(req.ScheduledStartUtc),
            ScheduledEndUtc = ToUtc(req.ScheduledEndUtc),
            DurationMinutes = req.DurationMinutes is > 0 ? req.DurationMinutes : null,
            IsPublished = req.IsPublished,
            ResultsPublished = req.ResultsPublished,
            CreatedAtUtc = DateTime.UtcNow
        };

        ApplyQuestionsAndAssignments(exam, req);

        _db.Exams.Add(exam);
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = User.GetUserRole(),
            Action = "ExamCreated",
            Details = $"Created exam '{exam.Title}' ({exam.TotalMarks} marks, Published={exam.IsPublished})."
        });
        await _db.SaveChangesAsync();

        return Ok(new { exam.Id, exam.Title, exam.TotalMarks });
    }

    [HttpPut("exams/{id:int}")]
    public async Task<IActionResult> UpdateExam(int id, [FromBody] ExamConfigRequest req)
    {
        var exam = await _db.Exams
            .Include(e => e.ExamQuestions)
            .Include(e => e.Assignments)
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam is null) return NotFound();
        if (!CanManageExam(exam)) return Forbid();

        var validation = await ValidateExamRequestAsync(req);
        if (validation.Error is not null) return BadRequest(new { error = validation.Error });

        exam.Title = req.Title.Trim();
        exam.Description = req.Description?.Trim() ?? "";
        exam.Instructions = req.Instructions?.Trim() ?? "";
        exam.SubjectId = req.SubjectId;
        exam.TotalMarks = validation.TotalMarks;
        exam.PassingMarks = req.PassingMarks;
        exam.UnansweredMarks = req.UnansweredMarks;
        exam.ScheduledStartUtc = ToUtc(req.ScheduledStartUtc);
        exam.ScheduledEndUtc = ToUtc(req.ScheduledEndUtc);
        exam.DurationMinutes = req.DurationMinutes is > 0 ? req.DurationMinutes : null;
        exam.IsPublished = req.IsPublished;
        exam.ResultsPublished = req.ResultsPublished;

        _db.ExamQuestions.RemoveRange(exam.ExamQuestions);
        _db.ExamAssignments.RemoveRange(exam.Assignments);
        ApplyQuestionsAndAssignments(exam, req);

        await _db.SaveChangesAsync();
        return Ok(new { exam.Id, exam.Title, exam.TotalMarks });
    }

    [HttpPatch("exams/{id:int}/publish")]
    public async Task<IActionResult> UpdatePublishState(int id, [FromBody] ExamPublishRequest req)
    {
        var exam = await _db.Exams
            .Include(e => e.Assignments)
            .FirstOrDefaultAsync(e => e.Id == id);
        if (exam is null) return NotFound();
        if (!CanManageExam(exam)) return Forbid();

        var newlyPublished = !exam.IsPublished && req.IsPublished;
        var newlyResultsPublished = !exam.ResultsPublished && req.ResultsPublished;

        exam.IsPublished = req.IsPublished;
        exam.ResultsPublished = req.ResultsPublished;

        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = User.GetUserRole(),
            Action = "ExamPublishUpdated",
            Details = $"Exam '{exam.Title}': Published={exam.IsPublished}, ResultsPublished={exam.ResultsPublished}."
        });
        await _db.SaveChangesAsync();

        var emailsSent = 0;
        if (_email.IsConfigured && newlyPublished)
        {
            var assignedIds = exam.Assignments.Where(a => a.StudentId.HasValue).Select(a => a.StudentId!.Value).ToList();
            var assignedGroups = exam.Assignments.Where(a => !string.IsNullOrWhiteSpace(a.StudentGroup)).Select(a => a.StudentGroup!).ToList();

            var students = await _db.Users
                .Where(u => u.Role == UserRoles.Student && u.IsActive &&
                            (assignedIds.Contains(u.Id) || (u.StudentGroup != null && assignedGroups.Contains(u.StudentGroup))))
                .ToListAsync();

            foreach (var stu in students)
            {
                var body = $"<h3>ExamSphere: New Examination Published</h3>" +
                           $"<p>Hello <strong>{stu.FullName}</strong>,</p>" +
                           $"<p>You have been assigned to <strong>{exam.Title}</strong>.</p>" +
                           $"<ul><li><strong>Window (UTC):</strong> {exam.ScheduledStartUtc:u} &rarr; {exam.ScheduledEndUtc:u}</li>" +
                           $"<li><strong>Total Marks:</strong> {exam.TotalMarks} (Passing: {exam.PassingMarks})</li></ul>" +
                           $"<p>Log in to ExamSphere during the scheduled window to begin.</p>";
                if (await _email.SendEmailAsync(stu.Email, $"[ExamSphere] Exam Scheduled: {exam.Title}", body))
                    emailsSent++;
            }
        }

        if (_email.IsConfigured && newlyResultsPublished)
        {
            var attempts = await _db.ExamAttempts
                .Include(a => a.Student)
                .Where(a => a.ExamId == exam.Id &&
                            (a.Status == "Submitted" || a.Status == "AutoSubmitted" || a.Status == "ForceSubmitted"))
                .ToListAsync();

            foreach (var att in attempts)
            {
                if (att.Student is null) continue;
                var outcome = att.Passed == true ? "PASSED" : "FAILED";
                var body = $"<h3>ExamSphere: Results Published</h3>" +
                           $"<p>Hello <strong>{att.Student.FullName}</strong>,</p>" +
                           $"<p>Results for <strong>{exam.Title}</strong> are now available:</p>" +
                           $"<ul><li><strong>Score:</strong> {att.MarksObtained}/{att.TotalMarks} ({att.Percentage}%)</li>" +
                           $"<li><strong>Status:</strong> {outcome}</li>" +
                           $"<li><strong>Integrity Trust Score:</strong> {att.TrustScore}/100</li></ul>";
                if (await _email.SendEmailAsync(att.Student.Email, $"[ExamSphere] Result Published: {exam.Title}", body))
                    emailsSent++;
            }
        }

        return Ok(new { exam.Id, exam.IsPublished, exam.ResultsPublished, emailsSent });
    }

    [HttpGet("exams/{id:int}/results")]
    public async Task<IActionResult> GetExamResults(int id)
    {
        var exam = await _db.Exams.FindAsync(id);
        if (exam is null) return NotFound();
        if (!CanManageExam(exam)) return Forbid();

        var attempts = await _db.ExamAttempts
            .Include(a => a.Student)
            .Include(a => a.Events)
            .Where(a => a.ExamId == id)
            .OrderByDescending(a => a.StartedAtUtc)
            .Select(a => new
            {
                a.Id,
                StudentName = a.Student != null ? a.Student.FullName : "",
                StudentEmail = a.Student != null ? a.Student.Email : "",
                RollNo = a.Student != null ? a.Student.RollOrEmployeeId : "",
                StudentGroup = a.Student != null ? a.Student.StudentGroup : null,
                a.Status,
                a.MarksObtained,
                a.TotalMarks,
                a.Percentage,
                a.Passed,
                a.RiskScore,
                TrustScore = Math.Clamp(100 - a.RiskScore, 0, 100),
                FlagCount = a.Events.Count(e => e.Category != "ProctorAction"),
                a.StartedAtUtc,
                a.EndedAtUtc
            })
            .ToListAsync();

        return Ok(new
        {
            exam = new { exam.Id, exam.Title, exam.TotalMarks, exam.PassingMarks, exam.ResultsPublished },
            attempts
        });
    }

    private bool CanManageExam(Exam exam) =>
        User.IsInRole(UserRoles.Administrator) || exam.CreatedByUserId == User.GetUserId();

    private static DateTime ToUtc(DateTime dt) =>
        dt.Kind == DateTimeKind.Utc ? dt : dt.ToUniversalTime();

    private async Task<(string? Error, int TotalMarks)> ValidateExamRequestAsync(ExamConfigRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Title))
            return ("Examination title is required.", 0);

        if (!await _db.Subjects.AnyAsync(s => s.Id == req.SubjectId))
            return ("Selected subject does not exist.", 0);

        if (req.QuestionIds is null || req.QuestionIds.Count == 0)
            return ("Select at least one question from the question bank.", 0);

        var start = ToUtc(req.ScheduledStartUtc);
        var end = ToUtc(req.ScheduledEndUtc);
        if (end <= start)
            return ("Scheduled end date/time must be after scheduled start date/time.", 0);

        var questions = await _db.Questions
            .Where(q => req.QuestionIds.Contains(q.Id))
            .ToListAsync();

        if (questions.Count == 0)
            return ("No valid questions found.", 0);

        var totalMarks = questions.Sum(q => q.Marks);
        if (req.PassingMarks < 0 || req.PassingMarks > totalMarks)
            return ($"Passing marks must be between 0 and {totalMarks}.", 0);

        return (null, totalMarks);
    }

    private static void ApplyQuestionsAndAssignments(Exam exam, ExamConfigRequest req)
    {
        var order = 1;
        foreach (var qId in req.QuestionIds.Distinct())
        {
            exam.ExamQuestions.Add(new ExamQuestion { QuestionId = qId, OrderIndex = order++ });
        }

        foreach (var sId in (req.AssignedStudentIds ?? new()).Distinct())
        {
            exam.Assignments.Add(new ExamAssignment { StudentId = sId });
        }

        foreach (var grp in (req.AssignedGroups ?? new()).Where(g => !string.IsNullOrWhiteSpace(g)).Select(g => g.Trim()).Distinct())
        {
            exam.Assignments.Add(new ExamAssignment { StudentGroup = grp });
        }
    }
}
