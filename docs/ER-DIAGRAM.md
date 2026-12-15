# ExamSphere — Entity-Relationship Diagram & Schema Reference

## 1. Entity-Relationship Diagram
```mermaid
erDiagram
    AppUser ||--o{ Exam : "creates"
    AppUser ||--o{ ExamAttempt : "attempts"
    AppUser ||--o{ ExamAssignment : "assigned_to"
    Subject ||--o{ Question : "contains"
    Subject ||--o{ Exam : "categorizes"
    Exam ||--o{ ExamQuestion : "includes"
    Question ||--o{ ExamQuestion : "mapped_to"
    Exam ||--o{ ExamAssignment : "assigns"
    Exam ||--o{ ExamAttempt : "has"
    ExamAttempt ||--o{ ProctorEvent : "records"

    AppUser {
        int Id PK
        string FullName
        string Email UK
        string RollOrEmployeeId
        string PasswordHash
        string Role
        string StudentGroup
        bool IsActive
        datetime CreatedAtUtc
    }

    Subject {
        int Id PK
        string Name
        string Code UK
        string Description
        int CreatedByUserId
        datetime CreatedAtUtc
    }

    Question {
        int Id PK
        int SubjectId FK
        string Prompt
        string OptionA
        string OptionB
        string OptionC
        string OptionD
        string CorrectOption
        int Marks
        string Difficulty
    }

    Exam {
        int Id PK
        string Title
        int SubjectId FK
        int CreatedByUserId FK
        int TotalMarks
        int PassingMarks
        int UnansweredMarks
        datetime ScheduledStartUtc
        datetime ScheduledEndUtc
        int DurationMinutes
        bool IsPublished
        bool ResultsPublished
    }

    ExamQuestion {
        int Id PK
        int ExamId FK
        int QuestionId FK
        int OrderIndex
    }

    ExamAssignment {
        int Id PK
        int ExamId FK
        int StudentId FK
        string StudentGroup
    }

    ExamAttempt {
        int Id PK
        int ExamId FK
        int StudentId FK
        string Status
        datetime StartedAtUtc
        datetime EffectiveEndUtc
        datetime EndedAtUtc
        string AnswersJson
        int MarksObtained
        int TotalMarks
        double Percentage
        bool Passed
        int RiskScore
    }

    ProctorEvent {
        int Id PK
        int AttemptId FK
        string EventType
        string Category
        string Severity
        int RiskDelta
        string Description
        string SnapshotBase64
        bool WarningDisplayed
        datetime TimestampUtc
    }

    SystemActivityLog {
        int Id PK
        int UserId
        string ActorEmail
        string ActorRole
        string Action
        string Details
        datetime TimestampUtc
    }
```

## 2. Table Structures & Data Types
| Table | Key Columns & Data Types | Constraints / Indexes |
|---|---|---|
| `Users` (`AppUser`) | `Id` (`INTEGER` PK), `FullName` (`TEXT(120)`), `Email` (`TEXT(180)`), `PasswordHash` (`TEXT`), `Role` (`TEXT(32)`), `StudentGroup` (`TEXT(64)` nullable), `IsActive` (`INTEGER/bool`), `CreatedAtUtc` (`TEXT/datetime`) | Unique Index on `Email` |
| `Subjects` (`Subject`) | `Id` (`INTEGER` PK), `Name` (`TEXT(120)`), `Code` (`TEXT(32)`), `Description` (`TEXT(500)`), `CreatedByUserId` (`INTEGER`), `CreatedAtUtc` (`TEXT`) | Unique Index on `Code` |
| `Questions` (`Question`) | `Id` (`INTEGER` PK), `SubjectId` (`INTEGER` FK), `Prompt` (`TEXT`), `OptionA`–`OptionD` (`TEXT(500)`), `CorrectOption` (`TEXT(4)`), `Marks` (`INTEGER`), `Difficulty` (`TEXT(16)`), `CreatedByUserId` (`INTEGER`) | FK `SubjectId -> Subjects.Id` (Cascade) |
| `Exams` (`Exam`) | `Id` (`INTEGER` PK), `Title` (`TEXT(200)`), `SubjectId` (`INTEGER` FK), `CreatedByUserId` (`INTEGER`), `TotalMarks` (`INTEGER`), `PassingMarks` (`INTEGER`), `UnansweredMarks` (`INTEGER`), `ScheduledStartUtc` (`TEXT`), `ScheduledEndUtc` (`TEXT`), `DurationMinutes` (`INTEGER` nullable), `IsPublished` (`bool`), `ResultsPublished` (`bool`) | FK `SubjectId -> Subjects.Id` |
| `ExamQuestions` | `Id` (`INTEGER` PK), `ExamId` (`INTEGER` FK), `QuestionId` (`INTEGER` FK), `OrderIndex` (`INTEGER`) | Cascade delete on `Exam` & `Question` |
| `ExamAssignments` | `Id` (`INTEGER` PK), `ExamId` (`INTEGER` FK), `StudentId` (`INTEGER` nullable), `StudentGroup` (`TEXT(64)` nullable) | Cascade delete on `Exam` |
| `ExamAttempts` | `Id` (`INTEGER` PK), `ExamId` (`INTEGER` FK), `StudentId` (`INTEGER` FK), `Status` (`TEXT(32)`), `StartedAtUtc` (`TEXT`), `EffectiveEndUtc` (`TEXT`), `EndedAtUtc` (`TEXT` nullable), `AnswersJson` (`TEXT`), `MarksObtained` (`INTEGER` nullable), `TotalMarks` (`INTEGER` nullable), `Percentage` (`REAL` nullable), `Passed` (`bool` nullable), `RiskScore` (`INTEGER`) | Unique Index on `(ExamId, StudentId)` preventing duplicate attempts |
| `ProctorEvents` | `Id` (`INTEGER` PK), `AttemptId` (`INTEGER` FK), `EventType` (`TEXT(64)`), `Category` (`TEXT(32)`), `Severity` (`TEXT(16)`), `RiskDelta` (`INTEGER`), `Description` (`TEXT(500)`), `SnapshotBase64` (`TEXT` nullable), `WarningDisplayed` (`bool`), `TimestampUtc` (`TEXT`) | FK `AttemptId -> ExamAttempts.Id` (Cascade) |
| `SystemActivityLogs` | `Id` (`INTEGER` PK), `UserId` (`INTEGER` nullable), `ActorEmail` (`TEXT(120)`), `ActorRole` (`TEXT(32)`), `Action` (`TEXT(64)`), `Details` (`TEXT(500)`), `TimestampUtc` (`TEXT`) | Audit trail for Admin monitoring |
