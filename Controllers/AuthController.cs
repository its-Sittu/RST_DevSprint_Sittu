using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api/auth")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly JwtTokenService _jwt;
    private readonly PasswordHasher<AppUser> _hasher = new();

    public AuthController(AppDbContext db, JwtTokenService jwt)
    {
        _db = db;
        _jwt = jwt;
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] LoginRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.Password))
        {
            return BadRequest(new { error = "Email and password are required." });
        }

        var emailNorm = request.Email.Trim().ToLowerInvariant();
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == emailNorm);
        if (user is null)
        {
            return Unauthorized(new { error = "Invalid email or password." });
        }

        if (!user.IsActive)
        {
            return StatusCode(403, new { error = "Your account has been deactivated by an Administrator." });
        }

        var verify = _hasher.VerifyHashedPassword(user, user.PasswordHash, request.Password);
        if (verify == PasswordVerificationResult.Failed)
        {
            return Unauthorized(new { error = "Invalid email or password." });
        }

        var token = _jwt.GenerateToken(user);

        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = user.Id,
            ActorEmail = user.Email,
            ActorRole = user.Role,
            Action = "UserLogin",
            Details = $"{user.FullName} ({user.Role}) logged in.",
            TimestampUtc = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        return Ok(new
        {
            token,
            serverUtcNow = DateTime.UtcNow,
            user = new UserDto(
                user.Id,
                user.FullName,
                user.Email,
                user.RollOrEmployeeId,
                user.Role,
                user.StudentGroup,
                user.IsActive,
                user.CreatedAtUtc
            )
        });
    }

    [HttpPost("register")]
    public async Task<IActionResult> RegisterStudent([FromBody] RegisterStudentRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.FullName) ||
            string.IsNullOrWhiteSpace(req.Email) ||
            string.IsNullOrWhiteSpace(req.Password))
        {
            return BadRequest(new { error = "Full name, email, and password are required." });
        }

        if (req.Password.Length < 6)
        {
            return BadRequest(new { error = "Password must be at least 6 characters." });
        }

        var emailNorm = req.Email.Trim().ToLowerInvariant();
        if (await _db.Users.AnyAsync(u => u.Email.ToLower() == emailNorm))
        {
            return Conflict(new { error = "An account with this email already exists. Please sign in." });
        }

        var student = new AppUser
        {
            FullName = req.FullName.Trim(),
            Email = emailNorm,
            RollOrEmployeeId = string.IsNullOrWhiteSpace(req.RollOrEmployeeId)
                ? $"STU-{DateTime.UtcNow:HHmmss}"
                : req.RollOrEmployeeId.Trim(),
            Role = UserRoles.Student,
            StudentGroup = string.IsNullOrWhiteSpace(req.StudentGroup) ? "CS-A" : req.StudentGroup.Trim(),
            IsActive = true,
            CreatedAtUtc = DateTime.UtcNow
        };
        student.PasswordHash = _hasher.HashPassword(student, req.Password);

        _db.Users.Add(student);
        _db.SystemActivityLogs.Add(new SystemActivityLog
        {
            ActorEmail = student.Email,
            ActorRole = UserRoles.Student,
            Action = "StudentRegistered",
            Details = $"Self-registered Student {student.FullName} ({student.Email}) in group {student.StudentGroup}.",
            TimestampUtc = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        var token = _jwt.GenerateToken(student);
        return Ok(new
        {
            token,
            serverUtcNow = DateTime.UtcNow,
            user = new UserDto(
                student.Id,
                student.FullName,
                student.Email,
                student.RollOrEmployeeId,
                student.Role,
                student.StudentGroup,
                student.IsActive,
                student.CreatedAtUtc
            )
        });
    }

    [Authorize]
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var userId = User.GetUserId();
        var user = await _db.Users.FindAsync(userId);
        if (user is null || !user.IsActive)
        {
            return Unauthorized();
        }

        return Ok(new
        {
            serverUtcNow = DateTime.UtcNow,
            user = new UserDto(
                user.Id,
                user.FullName,
                user.Email,
                user.RollOrEmployeeId,
                user.Role,
                user.StudentGroup,
                user.IsActive,
                user.CreatedAtUtc
            )
        });
    }
}
