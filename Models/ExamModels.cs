using System.ComponentModel.DataAnnotations;

namespace NetHack.Models;

public static class UserRoles
{
    public const string Administrator = "Administrator";
    public const string Examiner = "Examiner";
    public const string Student = "Student";

    public static readonly string[] All = [Administrator, Examiner, Student];
}

public class AppUser
{
    public int Id { get; set; }

    [Required, MaxLength(120)]
    public string FullName { get; set; } = string.Empty;

    [Required, MaxLength(180)]
    public string Email { get; set; } = string.Empty;

    [MaxLength(64)]
    public string RollOrEmployeeId { get; set; } = string.Empty;

    [Required]
    public string PasswordHash { get; set; } = string.Empty;

    [Required, MaxLength(32)]
    public string Role { get; set; } = UserRoles.Student;

    [MaxLength(64)]
    public string? StudentGroup { get; set; }

    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Subject
{
    public int Id { get; set; }

    [Required, MaxLength(120)]
    public string Name { get; set; } = string.Empty;

    [Required, MaxLength(32)]
    public string Code { get; set; } = string.Empty;

    [MaxLength(500)]
    public string Description { get; set; } = string.Empty;

    public int CreatedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public List<Question> Questions { get; set; } = new();
}

public class Question
{
    public int Id { get; set; }
    public int SubjectId { get; set; }
    public Subject? Subject { get; set; }

    [Required]
    public string Prompt { get; set; } = string.Empty;

    [Required, MaxLength(500)]
    public string OptionA { get; set; } = string.Empty;

    [Required, MaxLength(500)]
    public string OptionB { get; set; } = string.Empty;

    [Required, MaxLength(500)]
    public string OptionC { get; set; } = string.Empty;

    [Required, MaxLength(500)]
    public string OptionD { get; set; } = string.Empty;

    /// <summary>Server-only answer key: "A", "B", "C", or "D". Never exposed to student DTOs.</summary>
    [Required, MaxLength(4)]
    public string CorrectOption { get; set; } = "A";

    public int Marks { get; set; } = 2;

    /// <summary>Easy, Medium, or Hard</summary>
    [Required, MaxLength(16)]
    public string Difficulty { get; set; } = "Medium";

    public int CreatedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class Exam
{
    public int Id { get; set; }

    [Required, MaxLength(200)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(1500)]
    public string Description { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string Instructions { get; set; } = string.Empty;

    public int SubjectId { get; set; }
    public Subject? Subject { get; set; }

    public int CreatedByUserId { get; set; }
    public AppUser? CreatedByUser { get; set; }

    public int TotalMarks { get; set; }
    public int PassingMarks { get; set; }
    public int UnansweredMarks { get; set; } = 0;

    /// <summary>Stored strictly in UTC.</summary>
    public DateTime ScheduledStartUtc { get; set; }

    /// <summary>Stored strictly in UTC.</summary>
    public DateTime ScheduledEndUtc { get; set; }

    /// <summary>Optional per-student duration in minutes. Effective end = min(start + duration, ScheduledEndUtc).</summary>
    public int? DurationMinutes { get; set; }

    public bool IsPublished { get; set; }
    public bool ResultsPublished { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public List<ExamQuestion> ExamQuestions { get; set; } = new();
    public List<ExamAssignment> Assignments { get; set; } = new();
    public List<ExamAttempt> Attempts { get; set; } = new();
}

public class ExamQuestion
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public Exam? Exam { get; set; }

    public int QuestionId { get; set; }
    public Question? Question { get; set; }

    public int OrderIndex { get; set; }
}

public class ExamAssignment
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public Exam? Exam { get; set; }

    public int? StudentId { get; set; }
    public AppUser? Student { get; set; }

    [MaxLength(64)]
    public string? StudentGroup { get; set; }
}

public class ExamAttempt
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public Exam? Exam { get; set; }

    public int StudentId { get; set; }
    public AppUser? Student { get; set; }

    /// <summary>InProgress, Frozen, Submitted, AutoSubmitted, ForceSubmitted</summary>
    [Required, MaxLength(32)]
    public string Status { get; set; } = "InProgress";

    public DateTime StartedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime EffectiveEndUtc { get; set; }
    public DateTime? EndedAtUtc { get; set; }
    public DateTime LastHeartbeatUtc { get; set; } = DateTime.UtcNow;

    /// <summary>JSON dictionary mapping QuestionId -> selected option ("A"|"B"|"C"|"D").</summary>
    public string AnswersJson { get; set; } = "{}";

    public int? MarksObtained { get; set; }
    public int? TotalMarks { get; set; }
    public double? Percentage { get; set; }
    public bool? Passed { get; set; }

    /// <summary>0 (clean) to 100 (maximum risk).</summary>
    public int RiskScore { get; set; } = 0;
    public int TrustScore => Math.Clamp(100 - RiskScore, 0, 100);

    [MaxLength(128)]
    public string? ConnectionId { get; set; }
    public bool IsConnected { get; set; }
    public string? LatestThumbnail { get; set; }

    public List<ProctorEvent> Events { get; set; } = new();
}

public class ProctorEvent
{
    public int Id { get; set; }
    public int AttemptId { get; set; }
    public ExamAttempt? Attempt { get; set; }

    [Required, MaxLength(64)]
    public string EventType { get; set; } = string.Empty;

    [Required, MaxLength(32)]
    public string Category { get; set; } = "BrowserLock";

    [Required, MaxLength(16)]
    public string Severity { get; set; } = "Low";

    public int RiskDelta { get; set; }

    [MaxLength(500)]
    public string Description { get; set; } = string.Empty;

    public string? SnapshotBase64 { get; set; }
    public bool WarningDisplayed { get; set; }
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
}

public class SystemActivityLog
{
    public int Id { get; set; }
    public int? UserId { get; set; }

    [MaxLength(120)]
    public string ActorEmail { get; set; } = "system";

    [MaxLength(32)]
    public string ActorRole { get; set; } = "System";

    [Required, MaxLength(64)]
    public string Action { get; set; } = string.Empty;

    [MaxLength(500)]
    public string Details { get; set; } = string.Empty;

    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
}
