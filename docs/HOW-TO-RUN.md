# How to Run ExamSphere

## 1. Prerequisites
- **.NET 10 SDK** (`dotnet --version` &ge; `10.0.x`)
- **PostgreSQL 17** running on `localhost:5432` (`Username=postgres`, `Password=postgres`)
- Modern web browser (Chrome, Edge, or Firefox)
- Optional: Postman (to run `docs/ExamSphere.postman_collection.json`)

## 2. Configuration Requirements
Default configuration is in `appsettings.json`:
- `ConnectionStrings:DefaultConnection`: `Host=localhost;Port=5432;Database=examsphere;Username=postgres;Password=postgres`
- `Jwt:Key`: HMAC-SHA256 signing secret (at least 32 characters)
- `Jwt:Issuer`: `ExamSphere`
- `Jwt:Audience`: `ExamSphereUsers`
- `Jwt:ExpiryMinutes`: `480`

Environment variable overrides are documented in `docs/backend-env-example.env`.

## 3. Database Creation & EF Core Migrations
1. Restore packages and local tools (`dotnet-ef`):
   ```powershell
   dotnet restore
   dotnet tool restore
   ```
2. Apply EF Core migrations to create the `examsphere` PostgreSQL database and tables:
   ```powershell
   dotnet tool run dotnet-ef database update
   ```
   *(On application startup, `DbSeeder.Seed()` also calls `db.Database.Migrate()` and seeds initial demo users, subjects, 6 MCQs, and 2 scheduled examinations if the database is empty.)*

## 4. Running the Application
```powershell
dotnet run
```
- **Application UI**: `http://localhost:5000` (or the port shown in terminal output)
- **Swagger UI**: `http://localhost:5000/swagger`
- **OpenAPI Spec**: `http://localhost:5000/swagger/v1/swagger.json`

## 5. Seeded Demo Accounts
| Role | Email | Password |
|---|---|---|
| Administrator | `admin@examsphere.edu` | `Admin@123` |
| Examiner | `examiner@examsphere.edu` | `Examiner@123` |
| Student (`CS-A`) | `aarav@examsphere.edu` | `Student@123` |
| Student (`CS-A`) | `priya@examsphere.edu` | `Student@123` |

## 6. Troubleshooting Guide
- **`dotnet-ef` not found**: Run `dotnet tool restore` in the project directory before running `dotnet tool run dotnet-ef ...`.
- **Schema mismatch after pulling changes**: Delete local `examsphere.db*` and run `dotnet tool run dotnet-ef database update` (or restart `dotnet run`).
- **401 Unauthorized on Swagger or Postman**: Call `POST /api/auth/login` first and pass the returned `token` in the `Authorization: Bearer <token>` header.
- **Exam button disabled as "Upcoming"**: Check the scheduled start/end time in Examiner Studio; Rule 1 strictly blocks attempts before `ScheduledStartUtc`.
- **Camera/Mic unavailable**: The student portal automatically degrades gracefully if webcam/mic permissions are denied or absent, while keeping all browser-lock monitors (`TabSwitch`, `WindowBlur`, `FullscreenExit`, `CopyPasteAttempt`) active.
