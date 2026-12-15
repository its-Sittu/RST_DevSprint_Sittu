using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Hubs;
using NetHack.Models;

namespace NetHack.Services;

public class ExamLifecycleService
{
    private readonly IHubContext<ProctorHub> _hub;

    public ExamLifecycleService(IHubContext<ProctorHub> hub)
    {
        _hub = hub;
    }

    public async Task<bool> FinalizeAttemptAsync(
        AppDbContext db,
        ExamAttempt attempt,
        string finalStatus,
        string reason,
        CancellationToken ct = default)
    {
        if (ProctorEngine.IsFinalStatus(attempt.Status))
        {
            return false;
        }

        if (attempt.Exam is null || attempt.Exam.ExamQuestions.Count == 0)
        {
            await db.Entry(attempt).Reference(a => a.Exam).LoadAsync(ct);
            if (attempt.Exam is not null)
            {
                await db.Entry(attempt.Exam)
                    .Collection(e => e.ExamQuestions)
                    .Query()
                    .Include(eq => eq.Question)
                    .LoadAsync(ct);
            }
        }

        if (attempt.Student is null)
        {
            await db.Entry(attempt).Reference(a => a.Student).LoadAsync(ct);
        }

        var answers = ProctorEngine.ParseAnswers(attempt.AnswersJson);
        if (attempt.Exam is not null)
        {
            var (obtained, total, pct, passed) = ProctorEngine.EvaluateAttempt(attempt.Exam, answers);
            attempt.MarksObtained = obtained;
            attempt.TotalMarks = total;
            attempt.Percentage = pct;
            attempt.Passed = passed;
        }

        attempt.Status = finalStatus;
        attempt.EndedAtUtc = DateTime.UtcNow;
        attempt.IsConnected = false;

        if (finalStatus is "AutoSubmitted" or "ForceSubmitted")
        {
            db.ProctorEvents.Add(new ProctorEvent
            {
                AttemptId = attempt.Id,
                EventType = finalStatus == "AutoSubmitted" ? "AutoTimeExpiry" : "ForceSubmit",
                Category = "ProctorAction",
                Severity = "Action",
                RiskDelta = 0,
                Description = reason,
                TimestampUtc = DateTime.UtcNow
            });
        }

        db.SystemActivityLogs.Add(new SystemActivityLog
        {
            UserId = attempt.StudentId,
            ActorEmail = attempt.Student?.Email ?? "system",
            ActorRole = attempt.Student?.Role ?? "Student",
            Action = $"Attempt{finalStatus}",
            Details = $"Attempt #{attempt.Id} for '{attempt.Exam?.Title}' finalized ({finalStatus}). Score: {attempt.MarksObtained}/{attempt.TotalMarks}.",
            TimestampUtc = DateTime.UtcNow
        });

        await db.SaveChangesAsync(ct);

        var alertCount = await db.ProctorEvents.CountAsync(e => e.AttemptId == attempt.Id && e.Category != "ProctorAction", ct);
        var latest = await db.ProctorEvents
            .Where(e => e.AttemptId == attempt.Id)
            .OrderByDescending(e => e.TimestampUtc)
            .FirstOrDefaultAsync(ct);

        var summary = ProctorEngine.ToSummary(
            attempt,
            attempt.Exam?.Title ?? "Exam",
            alertCount,
            latest is null ? null : $"{latest.EventType}: {latest.Description}"
        );

        await _hub.Clients.Group("Proctors").SendAsync("ReceiveSessionUpdated", summary, ct);
        if (finalStatus == "AutoSubmitted")
        {
            await _hub.Clients.Group($"Attempt_{attempt.Id}").SendAsync("ReceiveAutoSubmitted", reason, ct);
        }
        else if (finalStatus == "ForceSubmitted")
        {
            await _hub.Clients.Group($"Attempt_{attempt.Id}").SendAsync("ReceiveForceSubmit", reason, ct);
        }

        return true;
    }

    public async Task<bool> CheckAndExpireIfNeededAsync(AppDbContext db, ExamAttempt attempt, CancellationToken ct = default)
    {
        if (ProctorEngine.IsFinalStatus(attempt.Status))
        {
            return true;
        }

        var now = DateTime.UtcNow;
        if (now >= attempt.EffectiveEndUtc || (attempt.Exam is not null && now >= attempt.Exam.ScheduledEndUtc))
        {
            await FinalizeAttemptAsync(
                db,
                attempt,
                "AutoSubmitted",
                "Examination window/duration expired and was automatically finalized by server.",
                ct);
            return true;
        }

        return false;
    }
}

public class ExamAutoFinalizerBackgroundService : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ExamAutoFinalizerBackgroundService> _logger;

    public ExamAutoFinalizerBackgroundService(
        IServiceScopeFactory scopeFactory,
        ILogger<ExamAutoFinalizerBackgroundService> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);

                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var lifecycle = scope.ServiceProvider.GetRequiredService<ExamLifecycleService>();

                var now = DateTime.UtcNow;
                var expiredAttempts = await db.ExamAttempts
                    .Include(a => a.Student)
                    .Include(a => a.Exam!)
                        .ThenInclude(e => e.ExamQuestions)
                        .ThenInclude(eq => eq.Question)
                    .Where(a => (a.Status == "InProgress" || a.Status == "Frozen") &&
                                (a.EffectiveEndUtc <= now || a.Exam!.ScheduledEndUtc <= now))
                    .ToListAsync(stoppingToken);

                foreach (var attempt in expiredAttempts)
                {
                    await lifecycle.FinalizeAttemptAsync(
                        db,
                        attempt,
                        "AutoSubmitted",
                        "Scheduled end time / attempt duration reached. Automatically submitted by server.",
                        stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error in ExamAutoFinalizerBackgroundService.");
            }
        }
    }
}
