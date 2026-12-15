# ExamSphere — System Architecture & Design Decisions

## 1. System Architecture Overview
ExamSphere follows a layered ASP.NET Core 10 architecture serving REST APIs, real-time SignalR hubs, Swagger/OpenAPI docs, and static modular frontend portals (`wwwroot/`).

```text
Browser Portals (wwwroot/)
  ├── Login / Admin / Examiner / Student / Proctor / Integrity Report
  └── REST (fetch + JWT) + WebSockets (SignalR /hubs/proctor)
         │
         ▼
ASP.NET Core Pipeline (Program.cs)
  ├── ExceptionHandlingMiddleware (Centralized JSON Error Responses)
  ├── Swagger / OpenAPI (/swagger)
  ├── Authentication (JWT Bearer + SignalR query access_token)
  ├── Authorization (RBAC: Administrator, Examiner, Student)
  ├── Controllers/  (HTTP endpoints & DTO mapping)
  ├── Hubs/         (ProctorHub real-time telemetry & commands)
  ├── Services/     (JwtTokenService, ExamLifecycleService, ExamAutoFinalizerBackgroundService)
  └── Data/         (AppDbContext + EF Core Migrations + DbSeeder)
         │
         ▼
PostgreSQL Database (examsphere)
```

## 2. Design Patterns Used
- **Layered Separation (Controllers &rarr; Services &rarr; Data Access)**: Controllers handle HTTP routing, input validation, and role attributes; `ExamLifecycleService` and `JwtTokenService` encapsulate domain workflows; `AppDbContext` manages EF Core persistence.
- **DTO Pattern**: All requests and responses use immutable C# `record` DTOs (`Models/Dtos.cs`), ensuring sensitive fields (`AppUser.PasswordHash`, `Question.CorrectOption`) are never serialized to unauthorized callers.
- **Dependency Injection (DI)**: Services (`JwtTokenService`, `ExamLifecycleService`, `AppDbContext`) are registered in the ASP.NET Core DI container with appropriate lifetimes (`Singleton`, `Scoped`).
- **Hosted Background Worker**: `ExamAutoFinalizerBackgroundService` inherits `BackgroundService` to enforce server-side exam expiry even if all student browsers disconnect.
- **Observer / Pub-Sub via SignalR**: `ProctorHub` broadcasts student telemetry and heartbeat thumbnails to connected proctors and pushes warnings/freeze/force-submit events back to individual attempt groups.
- **Centralized Exception Middleware**: `ExceptionHandlingMiddleware` intercepts unhandled exceptions and maps them to consistent HTTP status codes and JSON payloads.

## 3. Technical Decisions & Justifications
1. **Why Server-Authoritative UTC Timing?** Client clocks can be skewed or manipulated. All windows and attempt deadlines (`EffectiveEndUtc = min(StartedAtUtc + DurationMinutes, ScheduledEndUtc)`) are computed and enforced in UTC on the backend; the frontend timer only displays remaining time using a `serverUtcNow` offset.
2. **Why `sessionStorage` for JWT per Tab?** Storing the JWT in `sessionStorage` instead of `localStorage` allows an Examiner and a Student to be logged in simultaneously in two tabs of the same browser during live demos and QA testing.
3. **Why PostgreSQL + EF Core Migrations?** PostgreSQL provides production-grade ACID transactions, strong typing (`timestamp with time zone` for UTC), and concurrency for simultaneous student attempts, managed cleanly via versioned EF Core `Migrations/`.
4. **Why Best-Effort Browser Monitoring?** Browser APIs (`visibilitychange`, `blur`, `fullscreenchange`, `copy/paste`) can be affected by OS notifications or multi-monitor setups. ExamSphere explicitly treats these as **review signals with timestamps and student warnings** rather than claiming absolute cheat prevention.
