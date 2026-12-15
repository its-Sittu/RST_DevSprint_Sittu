using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api/admin")]
[Authorize(Roles = UserRoles.Administrator)]
public class AdminController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly PasswordHasher<AppUser> _hasher = new();
    private readonly IEmailService _email;

    public AdminController(AppDbContext db, IEmailService email)
    {
        _db = db;
        _email = email;
    }

    [HttpGet("users")]
    public async Task<IActionResult> GetUsers()
    {
        var users = await _db.Users
            .OrderBy(u => u.Role)
            .ThenBy(u => u.FullName)
            .Select(u => new UserDto(
                u.Id, u.FullName, u.Email, u.RollOrEmployeeId, u.Role, u.StudentGroup, u.IsActive, u.CreatedAtUtc
            ))
            .ToListAsync();

        return Ok(users);
    }

    [HttpPost("users")]
    public async Task<IActionResult> CreateUser([FromBody] CreateUserRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.FullName) ||
            string.IsNullOrWhiteSpace(req.Email) ||
            string.IsNullOrWhiteSpace(req.Password))
        {
            return BadRequest(new { error = "Full name, email, and password are required." });
        }

        if (!UserRoles.All.Contains(req.Role))
        {
            return BadRequest(new { error = "Invalid role. Use Administrator, Examiner, or Student." });
        }

        var emailNorm = req.Email.Trim().ToLowerInvariant();
        if (await _db.Users.AnyAsync(u => u.Email.ToLower() == emailNorm))
        {
            return Conflict(new { error = "An account with this email already exists." });
        }

        var user = new AppUser
        {
            FullName = req.FullName.Trim(),
            Email = emailNorm,
            RollOrEmployeeId = req.RollOrEmployeeId?.Trim() ?? "",
            Role = req.Role,
            StudentGroup = string.IsNullOrWhiteSpace(req.StudentGroup) ? null : req.StudentGroup.Trim(),
            IsActive = true,
            CreatedAtUtc = DateTime.UtcNow
        };
        user.PasswordHash = _hasher.HashPassword(user, req.Password);

        _db.Users.Add(user);
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = UserRoles.Administrator,
            Action = "UserCreated",
            Details = $"Created {user.Role} account for {user.Email}."
        });
        await _db.SaveChangesAsync();

        return Ok(new UserDto(
            user.Id, user.FullName, user.Email, user.RollOrEmployeeId, user.Role, user.StudentGroup, user.IsActive, user.CreatedAtUtc
        ));
    }

    [HttpPut("users/{id:int}")]
    public async Task<IActionResult> UpdateUser(int id, [FromBody] UpdateUserRequest req)
    {
        var user = await _db.Users.FindAsync(id);
        if (user is null) return NotFound();

        if (!UserRoles.All.Contains(req.Role))
        {
            return BadRequest(new { error = "Invalid role." });
        }

        if (user.Id == User.GetUserId() && !req.IsActive)
        {
            return BadRequest(new { error = "You cannot deactivate your own Administrator account." });
        }

        user.FullName = req.FullName.Trim();
        user.RollOrEmployeeId = req.RollOrEmployeeId?.Trim() ?? "";
        user.Role = req.Role;
        user.StudentGroup = string.IsNullOrWhiteSpace(req.StudentGroup) ? null : req.StudentGroup.Trim();
        user.IsActive = req.IsActive;

        if (!string.IsNullOrWhiteSpace(req.NewPassword))
        {
            user.PasswordHash = _hasher.HashPassword(user, req.NewPassword);
        }

        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = UserRoles.Administrator,
            Action = "UserUpdated",
            Details = $"Updated account {user.Email} (Role={user.Role}, Active={user.IsActive})."
        });
        await _db.SaveChangesAsync();

        return Ok(new UserDto(
            user.Id, user.FullName, user.Email, user.RollOrEmployeeId, user.Role, user.StudentGroup, user.IsActive, user.CreatedAtUtc
        ));
    }

    [HttpPatch("users/{id:int}/status")]
    public async Task<IActionResult> SetUserStatus(int id, [FromBody] SetUserStatusRequest req)
    {
        var user = await _db.Users.FindAsync(id);
        if (user is null) return NotFound();

        if (user.Id == User.GetUserId() && !req.IsActive)
        {
            return BadRequest(new { error = "You cannot deactivate your own Administrator account." });
        }

        user.IsActive = req.IsActive;
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = User.GetUserId(),
            ActorEmail = User.GetUserEmail(),
            ActorRole = UserRoles.Administrator,
            Action = req.IsActive ? "UserActivated" : "UserDeactivated",
            Details = $"{(req.IsActive ? "Activated" : "Deactivated")} account {user.Email}."
        });
        await _db.SaveChangesAsync();

        return Ok(new { user.Id, user.IsActive });
    }

    [HttpGet("activity")]
    public async Task<IActionResult> GetSystemActivity()
    {
        var logs = await _db.SystemActivityLogs
            .OrderByDescending(l => l.TimestampUtc)
            .Take(100)
            .ToListAsync();

        var stats = new
        {
            totalUsers = await _db.Users.CountAsync(),
            activeUsers = await _db.Users.CountAsync(u => u.IsActive),
            subjects = await _db.Subjects.CountAsync(),
            questions = await _db.Questions.CountAsync(),
            exams = await _db.Exams.CountAsync(),
            activeAttempts = await _db.ExamAttempts.CountAsync(a => a.Status == "InProgress" || a.Status == "Frozen"),
            completedAttempts = await _db.ExamAttempts.CountAsync(a => a.Status == "Submitted" || a.Status == "AutoSubmitted" || a.Status == "ForceSubmitted"),
            proctorFlags = await _db.ProctorEvents.CountAsync(e => e.Category != "ProctorAction")
        };

        return Ok(new { stats, logs });
    }

    [HttpGet("results")]
    public async Task<IActionResult> GetAllResults()
    {
        var results = await _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .OrderByDescending(a => a.StartedAtUtc)
            .Select(a => new
            {
                a.Id,
                a.ExamId,
                ExamTitle = a.Exam != null ? a.Exam.Title : "",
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
                a.StartedAtUtc,
                a.EndedAtUtc
            })
            .ToListAsync();

        return Ok(results);
    }

    public record TestEmailRequest(string ToEmail);

    [HttpPost("test-email")]
    public async Task<IActionResult> SendTestEmail([FromBody] TestEmailRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.ToEmail))
        {
            return BadRequest(new { error = "Recipient email is required." });
        }

        if (!_email.IsConfigured)
        {
            return BadRequest(new { error = "Gmail SMTP is not configured. Set Email:SenderEmail and Email:AppPassword in appsettings.json or User Secrets." });
        }

        var sent = await _email.SendEmailAsync(
            req.ToEmail,
            "[ExamSphere] Gmail SMTP Test",
            "<h3>ExamSphere Email Integration Active</h3><p>Your Gmail SMTP + App Password configuration is working!</p>");

        return sent
            ? Ok(new { sent = true, to = req.ToEmail })
            : StatusCode(502, new { error = "Failed to send email via Gmail SMTP. Check SenderEmail, AppPassword, and 2-Step Verification." });
    }
}
