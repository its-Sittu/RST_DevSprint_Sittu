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
public class SubjectsQuestionsController : ControllerBase
{
    private static readonly string[] ValidOptions = ["A", "B", "C", "D"];
    private static readonly string[] ValidDifficulties = ["Easy", "Medium", "Hard"];
    private readonly AppDbContext _db;

    public SubjectsQuestionsController(AppDbContext db)
    {
        _db = db;
    }

    [HttpGet("subjects")]
    public async Task<IActionResult> GetSubjects()
    {
        var subjects = await _db.Subjects
            .OrderBy(s => s.Name)
            .Select(s => new
            {
                s.Id,
                s.Name,
                s.Code,
                s.Description,
                QuestionCount = s.Questions.Count,
                s.CreatedAtUtc
            })
            .ToListAsync();

        return Ok(subjects);
    }

    [HttpPost("subjects")]
    public async Task<IActionResult> CreateSubject([FromBody] SubjectRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.Code))
        {
            return BadRequest(new { error = "Subject name and code are required." });
        }

        var code = req.Code.Trim().ToUpperInvariant();
        if (await _db.Subjects.AnyAsync(s => s.Code == code))
        {
            return Conflict(new { error = "A subject with this code already exists." });
        }

        var subject = new Subject
        {
            Name = req.Name.Trim(),
            Code = code,
            Description = req.Description?.Trim() ?? "",
            CreatedByUserId = User.GetUserId(),
            CreatedAtUtc = DateTime.UtcNow
        };

        _db.Subjects.Add(subject);
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = User.GetUserRole(),
            Action = "SubjectCreated",
            Details = $"Created subject {subject.Code} - {subject.Name}."
        });
        await _db.SaveChangesAsync();

        return Ok(subject);
    }

    [HttpPut("subjects/{id:int}")]
    public async Task<IActionResult> UpdateSubject(int id, [FromBody] SubjectRequest req)
    {
        var subject = await _db.Subjects.FindAsync(id);
        if (subject is null) return NotFound();

        subject.Name = req.Name.Trim();
        subject.Code = req.Code.Trim().ToUpperInvariant();
        subject.Description = req.Description?.Trim() ?? "";
        await _db.SaveChangesAsync();

        return Ok(subject);
    }

    [HttpDelete("subjects/{id:int}")]
    public async Task<IActionResult> DeleteSubject(int id)
    {
        var subject = await _db.Subjects.FindAsync(id);
        if (subject is null) return NotFound();

        if (await _db.Exams.AnyAsync(e => e.SubjectId == id))
        {
            return BadRequest(new { error = "Cannot delete a subject that is referenced by existing examinations." });
        }

        _db.Subjects.Remove(subject);
        await _db.SaveChangesAsync();
        return Ok(new { deleted = true });
    }

    [HttpGet("questions")]
    public async Task<IActionResult> GetQuestions([FromQuery] int? subjectId, [FromQuery] string? difficulty)
    {
        var query = _db.Questions.Include(q => q.Subject).AsQueryable();
        if (subjectId.HasValue) query = query.Where(q => q.SubjectId == subjectId.Value);
        if (!string.IsNullOrWhiteSpace(difficulty)) query = query.Where(q => q.Difficulty == difficulty);

        var list = await query
            .OrderByDescending(q => q.Id)
            .Select(q => new
            {
                q.Id,
                q.SubjectId,
                SubjectName = q.Subject != null ? q.Subject.Name : "",
                SubjectCode = q.Subject != null ? q.Subject.Code : "",
                q.Prompt,
                q.OptionA,
                q.OptionB,
                q.OptionC,
                q.OptionD,
                q.CorrectOption,
                q.Marks,
                q.Difficulty,
                q.CreatedAtUtc
            })
            .ToListAsync();

        return Ok(list);
    }

    [HttpPost("questions")]
    public async Task<IActionResult> CreateQuestion([FromBody] QuestionRequest req)
    {
        var err = ValidateQuestion(req);
        if (err is not null) return BadRequest(new { error = err });

        if (!await _db.Subjects.AnyAsync(s => s.Id == req.SubjectId))
        {
            return BadRequest(new { error = "Subject not found." });
        }

        var q = new Question
        {
            SubjectId = req.SubjectId,
            Prompt = req.Prompt.Trim(),
            OptionA = req.OptionA.Trim(),
            OptionB = req.OptionB.Trim(),
            OptionC = req.OptionC.Trim(),
            OptionD = req.OptionD.Trim(),
            CorrectOption = req.CorrectOption.Trim().ToUpperInvariant(),
            Marks = req.Marks,
            Difficulty = req.Difficulty,
            CreatedByUserId = User.GetUserId(),
            CreatedAtUtc = DateTime.UtcNow
        };

        _db.Questions.Add(q);
        await _db.SaveChangesAsync();
        return Ok(q);
    }

    [HttpPut("questions/{id:int}")]
    public async Task<IActionResult> UpdateQuestion(int id, [FromBody] QuestionRequest req)
    {
        var q = await _db.Questions.FindAsync(id);
        if (q is null) return NotFound();

        var err = ValidateQuestion(req);
        if (err is not null) return BadRequest(new { error = err });

        q.SubjectId = req.SubjectId;
        q.Prompt = req.Prompt.Trim();
        q.OptionA = req.OptionA.Trim();
        q.OptionB = req.OptionB.Trim();
        q.OptionC = req.OptionC.Trim();
        q.OptionD = req.OptionD.Trim();
        q.CorrectOption = req.CorrectOption.Trim().ToUpperInvariant();
        q.Marks = req.Marks;
        q.Difficulty = req.Difficulty;

        await _db.SaveChangesAsync();
        return Ok(q);
    }

    [HttpDelete("questions/{id:int}")]
    public async Task<IActionResult> DeleteQuestion(int id)
    {
        var q = await _db.Questions.FindAsync(id);
        if (q is null) return NotFound();

        _db.Questions.Remove(q);
        await _db.SaveChangesAsync();
        return Ok(new { deleted = true });
    }

    private static string? ValidateQuestion(QuestionRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Prompt) ||
            string.IsNullOrWhiteSpace(req.OptionA) ||
            string.IsNullOrWhiteSpace(req.OptionB) ||
            string.IsNullOrWhiteSpace(req.OptionC) ||
            string.IsNullOrWhiteSpace(req.OptionD))
        {
            return "Question prompt and all 4 options (A-D) are required.";
        }

        if (!ValidOptions.Contains(req.CorrectOption.Trim().ToUpperInvariant()))
        {
            return "CorrectOption must be A, B, C, or D.";
        }

        if (req.Marks <= 0)
        {
            return "Marks must be greater than zero.";
        }

        if (!ValidDifficulties.Contains(req.Difficulty))
        {
            return "Difficulty must be Easy, Medium, or Hard.";
        }

        return null;
    }
}
