using System.Text.Json;

namespace NetHack.Models;

// Auth
public record LoginRequest(string Email, string Password);

public record RegisterStudentRequest(
    string FullName,
    string Email,
    string RollOrEmployeeId,
    string Password,
    string? StudentGroup
);

public record UserDto(
    int Id,
    string FullName,
    string Email,
    string RollOrEmployeeId,
    string Role,
    string? StudentGroup,
    bool IsActive,
    DateTime CreatedAtUtc
);

public record CreateUserRequest(
    string FullName,
    string Email,
    string RollOrEmployeeId,
    string Password,
    string Role,
    string? StudentGroup
);

public record UpdateUserRequest(
    string FullName,
    string RollOrEmployeeId,
    string Role,
    string? StudentGroup,
    string? NewPassword,
    bool IsActive
);

public record SetUserStatusRequest(bool IsActive);

// Subjects & Questions
public record SubjectRequest(string Name, string Code, string? Description);

public record QuestionRequest(
    int SubjectId,
    string Prompt,
    string OptionA,
    string OptionB,
    string OptionC,
    string OptionD,
    string CorrectOption,
    int Marks,
    string Difficulty
);

// Exams & Scheduling
public record ExamConfigRequest(
    string Title,
    string? Description,
    string? Instructions,
    int SubjectId,
    List<int> QuestionIds,
    int PassingMarks,
    int UnansweredMarks,
    DateTime ScheduledStartUtc,
    DateTime ScheduledEndUtc,
    int? DurationMinutes,
    List<int> AssignedStudentIds,
    List<string> AssignedGroups,
    bool IsPublished,
    bool ResultsPublished
);

public record ExamPublishRequest(bool IsPublished, bool ResultsPublished);

// Student Exam Flow
public record SaveAnswersRequest(Dictionary<int, string> Answers);

public record StudentQuestionDto(
    int Id,
    int OrderIndex,
    string Prompt,
    string OptionA,
    string OptionB,
    string OptionC,
    string OptionD,
    int Marks,
    string Difficulty
);

// Proctoring & Telemetry
public record RecordBrowserEventRequest(
    string EventType,
    string? Description,
    bool WarningDisplayed = true,
    string? SnapshotBase64 = null
);

public record ProctorTelemetryRequest(
    int AttemptId,
    string EventType,
    string? Description,
    string? SnapshotBase64
);

public record AttemptSummaryDto(
    int Id,
    int ExamId,
    string ExamTitle,
    int StudentId,
    string StudentName,
    string StudentRollNo,
    string? StudentGroup,
    string Status,
    int RiskScore,
    int TrustScore,
    bool IsConnected,
    DateTime StartedAtUtc,
    DateTime EffectiveEndUtc,
    DateTime? EndedAtUtc,
    DateTime LastHeartbeatUtc,
    int AlertCount,
    string? LatestAlert,
    string? LatestThumbnail,
    int? MarksObtained,
    int? TotalMarks,
    double? Percentage,
    bool? Passed
);

public record ProctorAlertDto(
    int Id,
    int AttemptId,
    string StudentName,
    string StudentRollNo,
    string EventType,
    string Category,
    string Severity,
    int RiskDelta,
    int NewRiskScore,
    int NewTrustScore,
    string Description,
    string? SnapshotBase64,
    DateTime TimestampUtc
);

public record CategoryBreakdownDto(string Category, int EventCount, int TotalRiskAdded);

public record AnswerReviewDto(
    int QuestionId,
    int OrderIndex,
    string Prompt,
    int Marks,
    string? StudentOption,
    string CorrectOption,
    bool IsCorrect
);

public record IntegrityReportDto(
    AttemptSummaryDto Attempt,
    string Verdict,
    string VerdictSummary,
    List<CategoryBreakdownDto> CategoryBreakdown,
    List<ProctorAlertDto> Timeline,
    List<AnswerReviewDto> Answers
);

public static class ProctorEngine
{
    public record RuleSpec(string Category, string Severity, int RiskDelta);

    private static readonly Dictionary<string, RuleSpec> Rules = new(StringComparer.OrdinalIgnoreCase)
    {
        ["TabSwitch"] = new("BrowserLock", "Medium", 10),
        ["WindowBlur"] = new("BrowserLock", "Low", 6),
        ["FullscreenExit"] = new("BrowserLock", "Medium", 12),
        ["CopyPasteAttempt"] = new("BrowserLock", "Medium", 12),
        ["DevToolsAttempt"] = new("BrowserLock", "High", 20),
        ["NoFace"] = new("Vision", "Medium", 12),
        ["MultipleFaces"] = new("Vision", "High", 25),
        ["GazeAway"] = new("Vision", "Low", 7),
        ["FaceMovement"] = new("Vision", "Medium", 10),
        ["AudioSpike"] = new("Audio", "Medium", 10),
        ["TypingAnomaly"] = new("Behavioral", "High", 18),
        ["ProctorWarning"] = new("ProctorAction", "Action", 0),
        ["ExamFrozen"] = new("ProctorAction", "Action", 0),
        ["ExamResumed"] = new("ProctorAction", "Action", 0),
        ["ForceSubmit"] = new("ProctorAction", "Action", 0),
        ["AutoTimeExpiry"] = new("ProctorAction", "Action", 0),
        ["RoomScan360"] = new("Vision", "Action", 0),
        ["MicVoiceCheck"] = new("Audio", "Action", 0)
    };

    public static RuleSpec ResolveRule(string eventType) =>
        Rules.TryGetValue(eventType, out var spec) ? spec : new("Behavioral", "Low", 5);

    public static bool IsFinalStatus(string status) =>
        status is "Submitted" or "AutoSubmitted" or "ForceSubmitted";

    public static DateTime ComputeEffectiveEndUtc(Exam exam, DateTime startedAtUtc)
    {
        if (!exam.DurationMinutes.HasValue || exam.DurationMinutes.Value <= 0)
        {
            return exam.ScheduledEndUtc;
        }

        var byDuration = startedAtUtc.AddMinutes(exam.DurationMinutes.Value);
        return byDuration < exam.ScheduledEndUtc ? byDuration : exam.ScheduledEndUtc;
    }

    public static Dictionary<int, string> ParseAnswers(string answersJson)
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<int, string>>(answersJson) ?? new();
        }
        catch
        {
            return new();
        }
    }

    public static (int Obtained, int Total, double Percentage, bool Passed) EvaluateAttempt(Exam exam, Dictionary<int, string> answers)
    {
        var total = exam.ExamQuestions.Sum(eq => eq.Question?.Marks ?? 0);
        if (total <= 0) total = exam.TotalMarks;

        var obtained = 0;
        foreach (var eq in exam.ExamQuestions)
        {
            var q = eq.Question;
            if (q is null) continue;

            if (answers.TryGetValue(q.Id, out var ans) && !string.IsNullOrWhiteSpace(ans))
            {
                if (string.Equals(ans.Trim(), q.CorrectOption.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    obtained += q.Marks;
                }
            }
            else
            {
                obtained += exam.UnansweredMarks;
            }
        }

        var pct = total > 0 ? Math.Round((double)obtained / total * 100.0, 2) : 0.0;
        var passed = obtained >= exam.PassingMarks;
        return (obtained, total, pct, passed);
    }

    public static AttemptSummaryDto ToSummary(ExamAttempt attempt, string examTitle, int alertCount, string? latestAlert)
    {
        return new AttemptSummaryDto(
            attempt.Id,
            attempt.ExamId,
            examTitle,
            attempt.StudentId,
            attempt.Student?.FullName ?? "Student",
            attempt.Student?.RollOrEmployeeId ?? "",
            attempt.Student?.StudentGroup,
            attempt.Status,
            attempt.RiskScore,
            attempt.TrustScore,
            attempt.IsConnected,
            attempt.StartedAtUtc,
            attempt.EffectiveEndUtc,
            attempt.EndedAtUtc,
            attempt.LastHeartbeatUtc,
            alertCount,
            latestAlert,
            attempt.LatestThumbnail,
            attempt.MarksObtained,
            attempt.TotalMarks,
            attempt.Percentage,
            attempt.Passed
        );
    }

    public static (string Verdict, string Summary) EvaluateVerdict(int riskScore, int highSeverityCount)
    {
        if (riskScore >= 50 || highSeverityCount >= 2)
        {
            return ("High Risk", "Multiple high-confidence integrity anomalies detected. Manual review of flagged timestamps and snapshots is strongly recommended.");
        }

        if (riskScore >= 20 || highSeverityCount == 1)
        {
            return ("Review Recommended", "Moderate anomalies occurred during the session. Inspect the timestamped evidence timeline to confirm context.");
        }

        return ("Verified Clean", "Session completed within normal behavioral, visual, and browser-lock thresholds.");
    }
}
