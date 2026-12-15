# ExamSphere — Complete API Documentation

## 1. Authentication Flow
1. Client sends `POST /api/auth/login` with `email` and `password`.
2. Server verifies password hash (`PasswordHasher<AppUser>`) and checks `user.IsActive == true`.
3. Server signs an HMAC-SHA256 JWT containing `NameIdentifier`, `Email`, `Name`, `Role`, `rollNo`, and `studentGroup` claims.
4. Client sends `Authorization: Bearer <token>` on all protected HTTP endpoints and `?access_token=<token>` when connecting to SignalR `/hubs/proctor`.
5. Backend enforces `[Authorize(Roles = ...)]` and resource ownership (`CreatedByUserId` / `StudentId`) on every request.

---

## 2. Centralized Error Handling
Unhandled exceptions and validation errors return consistent JSON via `ExceptionHandlingMiddleware` or ASP.NET Core Problem/Error responses:
```json
{
  "error": "Examination is not available before the scheduled start time.",
  "statusCode": 403,
  "traceId": "0HN9A1B2C3:00000001"
}
```
| HTTP Status | Meaning |
|---|---|
| `200 OK` | Request succeeded |
| `400 Bad Request` | Validation failure (invalid options, marks <= 0, invalid schedule window) |
| `401 Unauthorized` | Missing or invalid JWT / bad login credentials |
| `403 Forbidden` | Role mismatch, deactivated account, or starting exam outside scheduled window |
| `404 Not Found` | Resource does not exist |
| `409 Conflict` | Duplicate email/code or duplicate submission on finalized attempt |
| `423 Locked` | Attempt is currently frozen by proctor |

---

## 3. Endpoint Reference & Examples

### A. Authentication
- `POST /api/auth/login`
  - **Request**: `{ "email": "examiner@examsphere.edu", "password": "Examiner@123" }`
  - **Response (`200`)**: `{ "token": "...", "serverUtcNow": "2026-12-15T06:20:00Z", "user": { "id": 2, "fullName": "Prof. Vikram Mehta", "role": "Examiner" } }`
- `GET /api/auth/me` (`[Authorize]`) -> returns `{ "serverUtcNow": "...", "user": { ... } }`

### B. Administrator User Management & System Activity (`Administrator` only)
- `GET /api/admin/users`
- `POST /api/admin/users`
  - **Request**: `{ "fullName": "Rohan Verma", "email": "rohan@examsphere.edu", "rollOrEmployeeId": "CS2026-088", "password": "Student@123", "role": "Student", "studentGroup": "CS-A" }`
- `PUT /api/admin/users/{id}`
- `PATCH /api/admin/users/{id}/status` -> `{ "isActive": false }`
- `GET /api/admin/activity` -> `{ "stats": { ... }, "logs": [ ... ] }`
- `GET /api/admin/results`

### C. Subject & Question Bank (`Administrator, Examiner`)
- `GET /api/subjects`, `POST /api/subjects`, `PUT /api/subjects/{id}`, `DELETE /api/subjects/{id}`
- `GET /api/questions?subjectId=&difficulty=`, `POST /api/questions`, `PUT /api/questions/{id}`, `DELETE /api/questions/{id}`
  - **Create Question Request**:
    ```json
    {
      "subjectId": 1,
      "prompt": "Which structure provides O(1) amortized lookup?",
      "optionA": "Linked List", "optionB": "Hash Table", "optionC": "Binary Tree", "optionD": "Stack",
      "correctOption": "B", "marks": 2, "difficulty": "Easy"
    }
    ```

### D. Examination Creation & Scheduling (`Administrator, Examiner`)
- `GET /api/manage/students`
- `GET /api/manage/exams`, `POST /api/manage/exams`, `PUT /api/manage/exams/{id}`
- `PATCH /api/manage/exams/{id}/publish` -> `{ "isPublished": true, "resultsPublished": true }`
- `GET /api/manage/exams/{id}/results`

### E. Student Examination Flow (`Student` only)
- `GET /api/student/exams` -> Assigned published exams + `serverUtcNow` + `windowState` (`Upcoming` / `Open` / `Ended`)
- `POST /api/student/exams/{examId}/start`
  - **Response (`200`)**: `{ "attemptId": 1, "status": "InProgress", "startedAtUtc": "...", "effectiveEndUtc": "...", "serverUtcNow": "...", "answers": {}, "exam": { "questions": [ { "id": 1, "orderIndex": 1, "prompt": "...", "optionA": "...", "optionB": "...", "optionC": "...", "optionD": "...", "marks": 2, "difficulty": "Easy" } ] } }`
  - *(Note: `correctOption` is strictly excluded.)*
- `GET /api/student/attempts/{attemptId}` -> State recovery on refresh/network drop
- `POST /api/student/attempts/{attemptId}/answers` -> `{ "answers": { "1": "B", "2": "C" } }`
- `POST /api/student/attempts/{attemptId}/submit` -> Evaluates MCQs and prevents duplicate submission (`409` if already finalized)
- `POST /api/student/attempts/{attemptId}/events`
  - **Request**: `{ "eventType": "TabSwitch", "description": "Page Visibility API detected hidden state.", "warningDisplayed": true }`
  - **Response (`200`)**: `{ "eventId": 1, "attemptId": 1, "examId": 1, "studentName": "Aarav Sharma", "eventType": "TabSwitch", "warningDisplayed": true, "riskScore": 10, "trustScore": 90, "timestampUtc": "..." }`
- `GET /api/student/results` -> Own results only when `ResultsPublished == true`

### F. Dashboard & Monitoring (`Administrator, Examiner`)
- `GET /api/dashboard/summary` -> Scoped Feature 7 summary (`counts`, `examParticipation`, `studentActivity`)
- `GET /api/monitoring/logs?examId=&attemptId=&eventType=` -> Scoped browser/proctor event logs
- `GET /api/proctoring/attempts` & `GET /api/proctoring/attempts/{id}/report`
- **Swagger/OpenAPI**: Interactive docs at `/swagger`, OpenAPI JSON at `/swagger/v1/swagger.json`
- **Postman**: Import [ExamSphere.postman_collection.json](ExamSphere.postman_collection.json)
