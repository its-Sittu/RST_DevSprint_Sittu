using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using NetHack.Models;

namespace NetHack.Data;

public static class DbSeeder
{
    public static void Seed(AppDbContext db)
    {
        db.Database.Migrate();

        if (db.Users.Any())
        {
            return;
        }

        var hasher = new PasswordHasher<AppUser>();

        var admin = new AppUser
        {
            FullName = "System Administrator",
            Email = "admin@examsphere.edu",
            RollOrEmployeeId = "ADM-001",
            Role = UserRoles.Administrator,
            IsActive = true
        };
        admin.PasswordHash = hasher.HashPassword(admin, "Admin@123");

        var examiner = new AppUser
        {
            FullName = "Prof. Vikram Mehta",
            Email = "examiner@examsphere.edu",
            RollOrEmployeeId = "FAC-104",
            Role = UserRoles.Examiner,
            IsActive = true
        };
        examiner.PasswordHash = hasher.HashPassword(examiner, "Examiner@123");

        var student1 = new AppUser
        {
            FullName = "Aarav Sharma",
            Email = "aarav@examsphere.edu",
            RollOrEmployeeId = "CS2026-042",
            Role = UserRoles.Student,
            StudentGroup = "CS-A",
            IsActive = true
        };
        student1.PasswordHash = hasher.HashPassword(student1, "Student@123");

        var student2 = new AppUser
        {
            FullName = "Priya Nair",
            Email = "priya@examsphere.edu",
            RollOrEmployeeId = "CS2026-057",
            Role = UserRoles.Student,
            StudentGroup = "CS-A",
            IsActive = true
        };
        student2.PasswordHash = hasher.HashPassword(student2, "Student@123");

        db.Users.AddRange(admin, examiner, student1, student2);
        db.SaveChanges();

        var subjDsa = new Subject
        {
            Name = "Data Structures & Algorithms",
            Code = "CS301",
            Description = "Asymptotic complexity, trees, graphs, hashing, and dynamic programming.",
            CreatedByUserId = examiner.Id
        };

        var subjDotNet = new Subject
        {
            Name = ".NET & Backend Engineering",
            Code = "CS405",
            Description = "ASP.NET Core, JWT security, Entity Framework Core, SignalR, and distributed systems.",
            CreatedByUserId = examiner.Id
        };

        db.Subjects.AddRange(subjDsa, subjDotNet);
        db.SaveChanges();

        var questions = new List<Question>
        {
            new()
            {
                SubjectId = subjDsa.Id,
                Prompt = "What is the worst-case time complexity of searching for a key in a balanced Binary Search Tree (AVL / Red-Black Tree) with n nodes?",
                OptionA = "O(1)",
                OptionB = "O(log n)",
                OptionC = "O(n)",
                OptionD = "O(n log n)",
                CorrectOption = "B",
                Marks = 2,
                Difficulty = "Easy",
                CreatedByUserId = examiner.Id
            },
            new()
            {
                SubjectId = subjDsa.Id,
                Prompt = "Which data structure provides amortized O(1) lookup and is typically backed by buckets with collision resolution?",
                OptionA = "Linked List",
                OptionB = "Binary Heap",
                OptionC = "Hash Table",
                OptionD = "Segment Tree",
                CorrectOption = "C",
                Marks = 2,
                Difficulty = "Easy",
                CreatedByUserId = examiner.Id
            },
            new()
            {
                SubjectId = subjDsa.Id,
                Prompt = "Which traversal of a Binary Search Tree visits keys in strictly non-decreasing sorted order?",
                OptionA = "Pre-order",
                OptionB = "In-order",
                OptionC = "Post-order",
                OptionD = "Level-order",
                CorrectOption = "B",
                Marks = 2,
                Difficulty = "Medium",
                CreatedByUserId = examiner.Id
            },
            new()
            {
                SubjectId = subjDotNet.Id,
                Prompt = "In ASP.NET Core dependency injection, which lifetime creates a single instance per HTTP request?",
                OptionA = "Transient",
                OptionB = "Scoped",
                OptionC = "Singleton",
                OptionD = "Static",
                CorrectOption = "B",
                Marks = 2,
                Difficulty = "Easy",
                CreatedByUserId = examiner.Id
            },
            new()
            {
                SubjectId = subjDotNet.Id,
                Prompt = "Which transport does SignalR prefer by default when both server and client support full-duplex real-time messaging?",
                OptionA = "Long Polling",
                OptionB = "Server-Sent Events",
                OptionC = "WebSockets",
                OptionD = "HTTP/1.0 Polling",
                CorrectOption = "C",
                Marks = 3,
                Difficulty = "Medium",
                CreatedByUserId = examiner.Id
            },
            new()
            {
                SubjectId = subjDotNet.Id,
                Prompt = "Why must exam countdowns and submission cutoffs be enforced by the backend server rather than trusting the client browser clock?",
                OptionA = "Browser clocks are always in UTC",
                OptionB = "Client clocks and JS timers can be tampered with via system settings or DevTools",
                OptionC = "Servers cannot store timestamps in UTC",
                OptionD = "JavaScript setInterval does not support minutes",
                CorrectOption = "B",
                Marks = 3,
                Difficulty = "Hard",
                CreatedByUserId = examiner.Id
            }
        };

        db.Questions.AddRange(questions);
        db.SaveChanges();

        var nowUtc = DateTime.UtcNow;
        var liveExam = new Exam
        {
            Title = "Mid-Term Engineering & .NET Assessment",
            Description = "Live proctored examination covering Algorithms and ASP.NET Core architecture.",
            Instructions = "Keep your camera and microphone enabled. Do not exit fullscreen, switch tabs, or attempt copy/paste. Your answers auto-save and the server enforces the deadline.",
            SubjectId = subjDotNet.Id,
            CreatedByUserId = examiner.Id,
            TotalMarks = questions.Sum(q => q.Marks),
            PassingMarks = 7,
            UnansweredMarks = 0,
            ScheduledStartUtc = nowUtc.AddMinutes(-15),
            ScheduledEndUtc = nowUtc.AddHours(3),
            DurationMinutes = 25,
            IsPublished = true,
            ResultsPublished = false,
            ExamQuestions = questions.Select((q, i) => new ExamQuestion
            {
                QuestionId = q.Id,
                OrderIndex = i + 1
            }).ToList(),
            Assignments = new List<ExamAssignment>
            {
                new() { StudentGroup = "CS-A" }
            }
        };

        var upcomingExam = new Exam
        {
            Title = "Algorithms Final Evaluation",
            Description = "Scheduled upcoming assessment to demonstrate server-side pre-start locking.",
            Instructions = "This exam opens automatically at the scheduled start time.",
            SubjectId = subjDsa.Id,
            CreatedByUserId = examiner.Id,
            TotalMarks = 6,
            PassingMarks = 4,
            UnansweredMarks = 0,
            ScheduledStartUtc = nowUtc.AddHours(2),
            ScheduledEndUtc = nowUtc.AddHours(4),
            DurationMinutes = 30,
            IsPublished = true,
            ResultsPublished = false,
            ExamQuestions = questions.Take(3).Select((q, i) => new ExamQuestion
            {
                QuestionId = q.Id,
                OrderIndex = i + 1
            }).ToList(),
            Assignments = new List<ExamAssignment>
            {
                new() { StudentGroup = "CS-A" }
            }
        };

        db.Exams.AddRange(liveExam, upcomingExam);
        db.SystemActivityLogs.Add(new SystemActivityLog
        {
            ActorEmail = "system",
            ActorRole = "System",
            Action = "DatabaseSeeded",
            Details = "Seeded Administrator, Examiner, Students (CS-A), 2 Subjects, 6 Questions, and 2 Scheduled Exams.",
            TimestampUtc = nowUtc
        });
        db.SaveChanges();
    }
}
