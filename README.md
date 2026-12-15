# ExamSphere — Online Examination, Evaluation & Real-Time Monitoring Platform

## 1. Project Title
**ExamSphere** — Role-Based Online Examination, Automatic Evaluation, and Real-Time Activity Monitoring System built on the `.NET 10` ecosystem.

---

## 2. Problem Statement
Educational institutions need a reliable, tamper-resistant platform to conduct scheduled online examinations, manage subject-wise question banks, assign students, automatically evaluate submissions, and monitor suspicious examination activity.

Common pitfalls in naive exam tools include:
- Exposing MCQ answer keys to the client browser.
- Relying on the student's local device clock instead of authoritative server UTC time.
- Weak UI-only role checks instead of backend RBAC.
- Lack of visibility into browser activity (tab switching, fullscreen exits, copy/paste) during active attempts.

**ExamSphere** solves these problems with strict backend RBAC, server-enforced UTC scheduling & automatic expiry finalization, server-side answer key isolation, and real-time browser + SignalR proctoring signals.

---

## 3. Tech Stack Used
- **Frontend**: HTML5, CSS3 (Responsive Dark UI), Vanilla ES6+ JavaScript Modules, `@microsoft/signalr` JS client, MediaPipe `@mediapipe/tasks-vision` (optional client-side face/gaze detection), Web Audio API.
- **Backend**: ASP.NET Core 10 (`Microsoft.NET.Sdk.Web`), REST Controllers, SignalR (`ProctorHub`), `BackgroundService` (`ExamAutoFinalizerBackgroundService`), Centralized `ExceptionHandlingMiddleware`.
- **Database**: PostgreSQL 17 with Entity Framework Core 10 (`Npgsql.EntityFrameworkCore.PostgreSQL`) and EF Core Migrations (`Migrations/`).
- **Authentication & Security**: JWT Bearer (`Microsoft.AspNetCore.Authentication.JwtBearer`), `PasswordHasher<AppUser>` (PBKDF2).
- **API Documentation & Testing**: Swashbuckle Swagger / OpenAPI (`/swagger`), Postman Collection v2.1 (`docs/ExamSphere.postman_collection.json`).

---

## 4. Installation Steps

### Prerequisites
- [.NET 10 SDK](https://dotnet.microsoft.com/download) (`10.0.x`)
- [PostgreSQL 17](https://www.postgresql.org/download/) running on `localhost:5432` (default credentials: `postgres` / `postgres`)
- Modern Chromium/Edge/Firefox browser (camera/mic optional for browser-lock demo)

### Step-by-Step Setup
1. **Clone / Open the repository**:
   ```powershell
   cd "c:\Users\sittu\Desktop\.Net Hack"
   ```
2. **Restore NuGet packages & local EF Core CLI tool**:
   ```powershell
   dotnet restore
   dotnet tool restore
   ```
3. **Apply Entity Framework Core Migrations**:
   ```powershell
   dotnet tool run dotnet-ef database update
   ```
   *(The app also executes `db.Database.Migrate()` and seeds demo accounts/questions automatically on startup.)*

### How to Run Backend & Frontend
ExamSphere serves both the ASP.NET Core Web APIs/SignalR hub and the static frontend (`wwwroot/`) from a single unified host:
```powershell
dotnet run
```
- **Web UI (Frontend)**: `http://localhost:5000` (or the URL printed in console)
- **Swagger / OpenAPI UI**: `http://localhost:5000/swagger`
- **OpenAPI JSON Spec**: `http://localhost:5000/swagger/v1/swagger.json`

### Seeded Demo Credentials
| Role | Email | Password |
|---|---|---|
| Administrator | `admin@examsphere.edu` | `Admin@123` |
| Examiner | `examiner@examsphere.edu` | `Examiner@123` |
| Student (`CS-A`) | `aarav@examsphere.edu` | `Student@123` |
| Student (`CS-A`) | `priya@examsphere.edu` | `Student@123` |

---

## 5. API Endpoints

### Authentication Details
All protected endpoints require an `Authorization: Bearer <jwt>` header returned by `POST /api/auth/login`. SignalR connections pass the token via `?access_token=<jwt>`.

### Major Endpoints
| Group | Endpoint | Role | Purpose |
|---|---|---|---|
| Auth | `POST /api/auth/login` | Public | Authenticate & issue JWT + `serverUtcNow` |
| Auth | `GET /api/auth/me` | Any Auth | Current user profile & `serverUtcNow` |
| Admin | `GET, POST, PUT /api/admin/users` | Administrator | Create, edit, and list users |
| Admin | `PATCH /api/admin/users/{id}/status` | Administrator | Activate/deactivate account |
| Admin | `GET /api/admin/activity` | Administrator | System audit logs & overall metrics |
| Admin | `GET /api/admin/results` | Administrator | All exam results |
| Subjects | `GET, POST, PUT, DELETE /api/subjects` | Admin, Examiner | Subject management |
| Questions | `GET, POST, PUT, DELETE /api/questions` | Admin, Examiner | 4-option MCQ bank (server-side answer key) |
| Exams | `GET, POST, PUT /api/manage/exams` | Admin, Examiner | Create/schedule exams & assignments |
| Exams | `PATCH /api/manage/exams/{id}/publish` | Admin, Examiner | Publish/unpublish exam & results |
| Student | `GET /api/student/exams` | Student | Assigned exams with UTC window state |
| Student | `POST /api/student/exams/{id}/start` | Student | Start/resume attempt (no `CorrectOption`) |
| Student | `POST /api/student/attempts/{id}/answers` | Student | Auto-save answers before expiry |
| Student | `POST /api/student/attempts/{id}/submit` | Student | Manual submit & automatic MCQ grading |
| Student | `POST /api/student/attempts/{id}/events` | Student | Record browser activity monitoring event |
| Student | `GET /api/student/results` | Student | View own published results |
| Dashboard | `GET /api/dashboard/summary` | Admin, Examiner | Feature 7 scoped analytics & event counts |
| Monitoring | `GET /api/monitoring/logs` | Admin, Examiner | Browser & proctoring activity logs |
| Reports | `GET /api/proctoring/attempts/{id}/report` | Admin, Examiner | Explainable Integrity Report |

### Request / Response Example (`POST /api/auth/login`)
```json
// Request
{ "email": "aarav@examsphere.edu", "password": "Student@123" }

// Response (200 OK)
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "serverUtcNow": "2026-12-15T06:15:00Z",
  "user": { "id": 3, "fullName": "Aarav Sharma", "role": "Student", "studentGroup": "CS-A" }
}
```
Full request/response examples and negative test cases are in [docs/API-DOCUMENTATION.md](docs/API-DOCUMENTATION.md) and [docs/ExamSphere.postman_collection.json](docs/ExamSphere.postman_collection.json).

---

## 6. Key UI Screens & Feature Walkthrough
| Screen | Route | Demonstrated Features |
|---|---|---|
| **Login Portal** | `/index.html` | Email/password JWT sign-in, per-tab `sessionStorage` isolation, 1-click demo logins. |
| **Administrator Console** | `/admin.html` | Feature 7 Global Analytics Dashboard, User Management CRUD + deactivation, All Results, System Activity Audit Log. |
| **Examiner Studio** | `/examiner.html` | Feature 7 Scoped Analytics Dashboard, Subject & 4-option MCQ Bank CRUD, Exam Scheduler (local time &rarr; UTC), Results & Publish toggles. |
| **Student Portal** | `/student.html` | Assigned exams with window badges, camera/mic check, server-synced countdown, answered/unanswered progress pill, auto-save, refresh recovery, warning banners, published results. |
| **Live Proctor Center** | `/proctor.html` | Real-time SignalR candidate grid, Trust Score gauges, live webcam previews, instant Warn / Freeze / Force Submit controls, evidence stream. |
| **Integrity Report** | `/report.html` | Explainable verdict, signal category breakdown, evaluated answers, timestamped evidence timeline with snapshots, print/PDF export. |

---

## 7. Database Schema
Core entities persisted via EF Core Migrations in `AppDbContext`:
- `AppUsers` (`Id`, `FullName`, `Email`, `RollOrEmployeeId`, `PasswordHash`, `Role`, `StudentGroup`, `IsActive`, `CreatedAtUtc`)
- `Subjects` (`Id`, `Name`, `Code`, `Description`, `CreatedByUserId`)
- `Questions` (`Id`, `SubjectId`, `Prompt`, `OptionA`–`OptionD`, `CorrectOption`, `Marks`, `Difficulty`)
- `Exams` (`Id`, `Title`, `SubjectId`, `CreatedByUserId`, `TotalMarks`, `PassingMarks`, `UnansweredMarks`, `ScheduledStartUtc`, `ScheduledEndUtc`, `DurationMinutes`, `IsPublished`, `ResultsPublished`)
- `ExamQuestions` & `ExamAssignments` (ordered exam-question mapping and student/group assignments)
- `ExamAttempts` (`Id`, `ExamId`, `StudentId`, `Status`, `StartedAtUtc`, `EffectiveEndUtc`, `EndedAtUtc`, `AnswersJson`, `MarksObtained`, `Percentage`, `Passed`, `RiskScore`)
- `ProctorEvents` (`Id`, `AttemptId`, `EventType`, `Category`, `Severity`, `RiskDelta`, `Description`, `SnapshotBase64`, `WarningDisplayed`, `TimestampUtc`)
- `SystemActivityLogs` (`Id`, `UserId`, `ActorEmail`, `ActorRole`, `Action`, `Details`, `TimestampUtc`)

See [docs/ER-DIAGRAM.md](docs/ER-DIAGRAM.md) for the full Mermaid diagram, column types, and foreign keys.

---

## 8. Future Improvements & Scalability Considerations
- **Features to Add**: Descriptive/coding question runners with sandboxed execution, randomized question shuffling per student, bulk CSV student & question import, and PDF certificate export.
- **Scalability**:
  - Switch EF Core provider from SQLite to **PostgreSQL / SQL Server** via `ConnectionStrings:DefaultConnection` for high write concurrency.
  - Add a **SignalR Redis Backplane** for horizontal scaling across multiple backend instances.
  - Offload webcam snapshot blobs from SQLite text columns to **Azure Blob Storage / S3**.
  - Move `ExamAutoFinalizerBackgroundService` to a distributed scheduler (e.g., Hangfire or Quartz.NET) with optimistic concurrency tokens on `ExamAttempt`.
