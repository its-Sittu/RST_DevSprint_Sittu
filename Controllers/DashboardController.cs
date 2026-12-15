using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetHack.Data;
using NetHack.Models;
using NetHack.Services;

namespace NetHack.Controllers;

[ApiController]
[Route("api/dashboard")]
[Authorize(Roles = "Administrator,Examiner")]
public class DashboardController : ControllerBase
{
    private readonly AppDbContext _db;

    public DashboardController(AppDbContext db)
    {
        _db = db;
    }

    [HttpGet("summary")]
    public async Task<IActionResult> GetDashboardSummary()
    {
        var userId = User.GetUserId();
        var isAdmin = User.IsInRole(UserRoles.Administrator);
        var nowUtc = DateTime.UtcNow;

        var examsQuery = _db.Exams
            .Include(e => e.Subject)
            .Include(e => e.Assignments)
            .Include(e => e.Attempts)
                .ThenInclude(a => a.Student)
            .Include(e => e.Attempts)
                .ThenInclude(a => a.Events)
            .AsQueryable();

        if (!isAdmin)
        {
            examsQuery = examsQuery.Where(e => e.CreatedByUserId == userId);
        }

        var exams = await examsQuery.OrderByDescending(e => e.ScheduledStartUtc).ToListAsync();
        var allAttempts = exams.SelectMany(e => e.Attempts).ToList();
        var allEvents = allAttempts.SelectMany(a => a.Events).ToList();

        int totalStudentsCount;
        int totalExaminersCount;
        if (isAdmin)
        {
            totalStudentsCount = await _db.Users.CountAsync(u => u.Role == UserRoles.Student);
            totalExaminersCount = await _db.Users.CountAsync(u => u.Role == UserRoles.Examiner);
        }
        else
        {
            // Examiners see only authorized students assigned to or attempting their exams
            var examGroups = exams.SelectMany(e => e.Assignments)
                .Where(a => !string.IsNullOrWhiteSpace(a.StudentGroup))
                .Select(a => a.StudentGroup!)
                .Distinct()
                .ToList();
            var assignedIds = exams.SelectMany(e => e.Assignments)
                .Where(a => a.StudentId.HasValue)
                .Select(a => a.StudentId!.Value)
                .ToHashSet();
            foreach (var att in allAttempts) assignedIds.Add(att.StudentId);

            totalStudentsCount = await _db.Users.CountAsync(u =>
                u.Role == UserRoles.Student &&
                (assignedIds.Contains(u.Id) || (u.StudentGroup != null && examGroups.Contains(u.StudentGroup))));
            totalExaminersCount = 1;
        }

        var upcomingCount = exams.Count(e => nowUtc < e.ScheduledStartUtc);
        var activeCount = exams.Count(e => nowUtc >= e.ScheduledStartUtc && nowUtc < e.ScheduledEndUtc);
        var completedCount = exams.Count(e => nowUtc >= e.ScheduledEndUtc);

        var tabSwitchCount = allEvents.Count(ev => ev.EventType == "TabSwitch");
        var fullscreenExitCount = allEvents.Count(ev => ev.EventType == "FullscreenExit");
        var copyPasteCount = allEvents.Count(ev => ev.EventType == "CopyPasteAttempt");

        var examParticipation = exams.Select(e =>
        {
            var finished = e.Attempts.Where(a => ProctorEngine.IsFinalStatus(a.Status)).ToList();
            var passedCount = finished.Count(a => a.Passed == true);
            var failedCount = finished.Count(a => a.Passed == false);
            var evs = e.Attempts.SelectMany(a => a.Events).ToList();

            return new
            {
                e.Id,
                e.Title,
                SubjectName = e.Subject?.Name ?? "",
                e.ScheduledStartUtc,
                e.ScheduledEndUtc,
                ScheduleState = nowUtc < e.ScheduledStartUtc ? "Upcoming" : nowUtc < e.ScheduledEndUtc ? "Active" : "Completed",
                TotalAttempts = e.Attempts.Count,
                InProgressAttempts = e.Attempts.Count(a => a.Status is "InProgress" or "Frozen"),
                CompletedAttempts = finished.Count,
                PassedCount = passedCount,
                FailedCount = failedCount,
                AveragePercentage = finished.Count > 0 ? Math.Round(finished.Average(a => a.Percentage ?? 0), 1) : 0,
                TabSwitchCount = evs.Count(x => x.EventType == "TabSwitch"),
                FullscreenExitCount = evs.Count(x => x.EventType == "FullscreenExit"),
                CopyPasteCount = evs.Count(x => x.EventType == "CopyPasteAttempt")
            };
        });

        var studentActivity = allAttempts
            .OrderByDescending(a => a.StartedAtUtc)
            .Select(a => new
            {
                AttemptId = a.Id,
                ExamId = a.ExamId,
                ExamTitle = a.Exam?.Title ?? "",
                StudentId = a.StudentId,
                StudentName = a.Student?.FullName ?? "",
                RollNo = a.Student?.RollOrEmployeeId ?? "",
                a.Status,
                a.MarksObtained,
                a.TotalMarks,
                a.Percentage,
                a.Passed,
                a.TrustScore,
                TabSwitchCount = a.Events.Count(e => e.EventType == "TabSwitch"),
                FullscreenExitCount = a.Events.Count(e => e.EventType == "FullscreenExit"),
                CopyPasteCount = a.Events.Count(e => e.EventType == "CopyPasteAttempt"),
                OtherSignalsCount = a.Events.Count(e =>
                    e.Category != "ProctorAction" &&
                    e.EventType != "TabSwitch" &&
                    e.EventType != "FullscreenExit" &&
                    e.EventType != "CopyPasteAttempt"),
                TotalBrowserFlags = a.Events.Count(e => e.Category != "ProctorAction"),
                a.StartedAtUtc,
                a.EndedAtUtc
            });

        return Ok(new
        {
            scope = isAdmin ? "Global (Administrator)" : "Managed Exams Only (Examiner)",
            counts = new
            {
                totalStudents = totalStudentsCount,
                totalExaminers = totalExaminersCount,
                totalExaminations = exams.Count,
                upcomingExaminations = upcomingCount,
                activeExaminations = activeCount,
                completedExaminations = completedCount,
                tabSwitchCount,
                fullscreenExitCount,
                copyPasteCount
            },
            examParticipation,
            studentActivity
        });
    }
}
