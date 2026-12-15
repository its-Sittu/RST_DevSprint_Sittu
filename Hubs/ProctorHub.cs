using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Hubs;

[Authorize]
public class ProctorHub : Hub
{
    private const string ProctorsGroup = "Proctors";
    private readonly AppDbContext _db;
    private readonly ExamLifecycleService _lifecycle;

    public ProctorHub(AppDbContext db, ExamLifecycleService lifecycle)
    {
        _db = db;
        _lifecycle = lifecycle;
    }

    private static string AttemptGroup(int attemptId) => $"Attempt_{attemptId}";

    [Authorize(Roles = "Administrator,Examiner")]
    public async Task JoinAsProctor()
    {
        await Groups.AddToGroupAsync(Context.ConnectionId, ProctorsGroup);

        var userId = Context.User?.GetUserId() ?? 0;
        var isAdmin = Context.User?.IsInRole(UserRoles.Administrator) ?? false;

        var query = _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events)
            .AsQueryable();

        if (!isAdmin)
        {
            query = query.Where(a => a.Exam != null && a.Exam.CreatedByUserId == userId);
        }

        var attempts = await query.OrderByDescending(a => a.StartedAtUtc).ToListAsync();
        var summaries = attempts.Select(a =>
        {
            var latest = a.Events.OrderByDescending(e => e.TimestampUtc).FirstOrDefault();
            return ProctorEngine.ToSummary(
                a,
                a.Exam?.Title ?? "Exam",
                a.Events.Count(e => e.Category != "ProctorAction"),
                latest is null ? null : $"{latest.EventType}: {latest.Description}"
            );
        }).ToList();

        var attemptIds = attempts.Select(a => a.Id).ToList();
        var recentAlerts = await _db.ProctorEvents
            .Include(e => e.Attempt!)
                .ThenInclude(a => a.Student)
            .Where(e => attemptIds.Contains(e.AttemptId))
            .OrderByDescending(e => e.TimestampUtc)
            .Take(40)
            .Select(e => new ProctorAlertDto(
                e.Id,
                e.AttemptId,
                e.Attempt != null && e.Attempt.Student != null ? e.Attempt.Student.FullName : "Student",
                e.Attempt != null && e.Attempt.Student != null ? e.Attempt.Student.RollOrEmployeeId : "",
                e.EventType,
                e.Category,
                e.Severity,
                e.RiskDelta,
                e.Attempt != null ? e.Attempt.RiskScore : 0,
                e.Attempt != null ? Math.Clamp(100 - e.Attempt.RiskScore, 0, 100) : 100,
                e.Description,
                e.SnapshotBase64,
                e.TimestampUtc
            ))
            .ToListAsync();

        await Clients.Caller.SendAsync("InitialProctorState", summaries, recentAlerts);
    }

    [Authorize(Roles = UserRoles.Student)]
    public async Task JoinAsStudent(int attemptId)
    {
        var studentId = Context.User?.GetUserId() ?? 0;
        var attempt = await _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events)
            .FirstOrDefaultAsync(a => a.Id == attemptId && a.StudentId == studentId);

        if (attempt is null) return;

        attempt.ConnectionId = Context.ConnectionId;
        attempt.IsConnected = true;
        attempt.LastHeartbeatUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        Context.Items["AttemptId"] = attemptId;
        await Groups.AddToGroupAsync(Context.ConnectionId, AttemptGroup(attemptId));

        await BroadcastAttemptSummaryAsync(attempt);
        await Clients.Caller.SendAsync("ReceiveScoreUpdate", attempt.RiskScore, attempt.TrustScore, attempt.Status);
    }

    [Authorize(Roles = UserRoles.Student)]
    public async Task SendHeartbeat(int attemptId, string? liveThumbnailBase64)
    {
        var studentId = Context.User?.GetUserId() ?? 0;
        var attempt = await _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events)
            .FirstOrDefaultAsync(a => a.Id == attemptId && a.StudentId == studentId);

        if (attempt is null) return;
        if (await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt)) return;

        attempt.LastHeartbeatUtc = DateTime.UtcNow;
        attempt.IsConnected = true;
        if (!string.IsNullOrWhiteSpace(liveThumbnailBase64) && liveThumbnailBase64.Length < 150_000)
        {
            attempt.LatestThumbnail = liveThumbnailBase64;
        }

        await _db.SaveChangesAsync();
        await BroadcastAttemptSummaryAsync(attempt);
    }

    [Authorize(Roles = UserRoles.Student)]
    public async Task SendTelemetryEvent(ProctorTelemetryRequest request)
    {
        var studentId = Context.User?.GetUserId() ?? 0;
        var attempt = await _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events)
            .FirstOrDefaultAsync(a => a.Id == request.AttemptId && a.StudentId == studentId);

        if (attempt is null || ProctorEngine.IsFinalStatus(attempt.Status)) return;
        if (await _lifecycle.CheckAndExpireIfNeededAsync(_db, attempt)) return;

        var rule = ProctorEngine.ResolveRule(request.EventType);
        attempt.RiskScore = Math.Clamp(attempt.RiskScore + rule.RiskDelta, 0, 100);
        attempt.LastHeartbeatUtc = DateTime.UtcNow;

        if (!string.IsNullOrWhiteSpace(request.SnapshotBase64) && request.SnapshotBase64.Length < 250_000)
        {
            attempt.LatestThumbnail = request.SnapshotBase64;
        }

        var proctorEvent = new ProctorEvent
        {
            AttemptId = attempt.Id,
            EventType = request.EventType,
            Category = rule.Category,
            Severity = rule.Severity,
            RiskDelta = rule.RiskDelta,
            Description = string.IsNullOrWhiteSpace(request.Description) ? request.EventType : request.Description.Trim(),
            SnapshotBase64 = request.SnapshotBase64,
            WarningDisplayed = true,
            TimestampUtc = DateTime.UtcNow
        };

        _db.ProctorEvents.Add(proctorEvent);
        await _db.SaveChangesAsync();

        var alertDto = new ProctorAlertDto(
            proctorEvent.Id,
            attempt.Id,
            attempt.Student?.FullName ?? "Student",
            attempt.Student?.RollOrEmployeeId ?? "",
            proctorEvent.EventType,
            proctorEvent.Category,
            proctorEvent.Severity,
            proctorEvent.RiskDelta,
            attempt.RiskScore,
            attempt.TrustScore,
            proctorEvent.Description,
            proctorEvent.SnapshotBase64,
            proctorEvent.TimestampUtc
        );

        await Clients.Group(ProctorsGroup).SendAsync("ReceiveProctorAlert", alertDto);
        await BroadcastAttemptSummaryAsync(attempt);
        await Clients.Group(AttemptGroup(attempt.Id)).SendAsync("ReceiveScoreUpdate", attempt.RiskScore, attempt.TrustScore, attempt.Status);
    }

    [Authorize(Roles = "Administrator,Examiner")]
    public async Task SendWarning(int attemptId, string message)
    {
        var attempt = await LoadAuthorizedAttemptForProctorAsync(attemptId);
        if (attempt is null) return;

        var cleanMessage = string.IsNullOrWhiteSpace(message)
            ? "Proctor Warning: Suspicious activity noticed. Please stay focused on your exam."
            : message.Trim();

        await RecordProctorActionAsync(attempt, "ProctorWarning", cleanMessage);
        await Clients.Group(AttemptGroup(attemptId)).SendAsync("ReceiveWarning", cleanMessage);
    }

    [Authorize(Roles = "Administrator,Examiner")]
    public async Task ToggleFreeze(int attemptId, bool freeze, string? reason)
    {
        var attempt = await LoadAuthorizedAttemptForProctorAsync(attemptId);
        if (attempt is null || ProctorEngine.IsFinalStatus(attempt.Status)) return;

        attempt.Status = freeze ? "Frozen" : "InProgress";
        var actionText = freeze
            ? (string.IsNullOrWhiteSpace(reason) ? "Exam paused by proctor for live verification." : reason.Trim())
            : (string.IsNullOrWhiteSpace(reason) ? "Exam resumed by proctor." : reason.Trim());

        await RecordProctorActionAsync(attempt, freeze ? "ExamFrozen" : "ExamResumed", actionText);
        await Clients.Group(AttemptGroup(attemptId)).SendAsync("ReceiveFreezeState", freeze, actionText);
    }

    [Authorize(Roles = "Administrator,Examiner")]
    public async Task ForceSubmit(int attemptId, string? reason)
    {
        var attempt = await LoadAuthorizedAttemptForProctorAsync(attemptId, includeQuestions: true);
        if (attempt is null || ProctorEngine.IsFinalStatus(attempt.Status)) return;

        var cleanReason = string.IsNullOrWhiteSpace(reason)
            ? "Exam terminated and force-submitted by proctor due to integrity policy."
            : reason.Trim();

        await _lifecycle.FinalizeAttemptAsync(_db, attempt, "ForceSubmitted", cleanReason);
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Context.Items.TryGetValue("AttemptId", out var raw) && raw is int attemptId)
        {
            var attempt = await _db.ExamAttempts
                .Include(a => a.Exam)
                .Include(a => a.Student)
                .Include(a => a.Events)
                .FirstOrDefaultAsync(a => a.Id == attemptId);

            if (attempt is not null && attempt.ConnectionId == Context.ConnectionId)
            {
                attempt.IsConnected = false;
                await _db.SaveChangesAsync();
                await BroadcastAttemptSummaryAsync(attempt);
            }
        }

        await base.OnDisconnectedAsync(exception);
    }

    private async Task<ExamAttempt?> LoadAuthorizedAttemptForProctorAsync(int attemptId, bool includeQuestions = false)
    {
        IQueryable<ExamAttempt> query = _db.ExamAttempts
            .Include(a => a.Exam)
            .Include(a => a.Student)
            .Include(a => a.Events);

        if (includeQuestions)
        {
            query = query
                .Include(a => a.Exam!)
                .ThenInclude(e => e.ExamQuestions)
                .ThenInclude(eq => eq.Question);
        }

        var attempt = await query.FirstOrDefaultAsync(a => a.Id == attemptId);
        if (attempt is null) return null;

        var isAdmin = Context.User?.IsInRole(UserRoles.Administrator) ?? false;
        if (!isAdmin && attempt.Exam?.CreatedByUserId != (Context.User?.GetUserId() ?? 0))
        {
            return null;
        }

        return attempt;
    }

    private async Task RecordProctorActionAsync(ExamAttempt attempt, string eventType, string description)
    {
        var ev = new ProctorEvent
        {
            AttemptId = attempt.Id,
            EventType = eventType,
            Category = "ProctorAction",
            Severity = "Action",
            RiskDelta = 0,
            Description = description,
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
            null,
            ev.TimestampUtc
        );

        await Clients.Group(ProctorsGroup).SendAsync("ReceiveProctorAlert", alertDto);
        await BroadcastAttemptSummaryAsync(attempt);
    }

    private async Task BroadcastAttemptSummaryAsync(ExamAttempt attempt)
    {
        var latest = attempt.Events.OrderByDescending(e => e.TimestampUtc).FirstOrDefault();
        var summary = ProctorEngine.ToSummary(
            attempt,
            attempt.Exam?.Title ?? "Exam",
            attempt.Events.Count(e => e.Category != "ProctorAction"),
            latest is null ? null : $"{latest.EventType}: {latest.Description}"
        );

        await Clients.Group(ProctorsGroup).SendAsync("ReceiveSessionUpdated", summary);
    }
}
