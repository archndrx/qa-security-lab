[![Security Tests](https://github.com/archndrx/qa-security-lab/actions/workflows/security-tests.yml/badge.svg)](https://github.com/archndrx/qa-security-lab/actions/workflows/security-tests.yml)

# QA Security Playground

A security-focused testing playground built to demonstrate **security testing, API testing, automated security regression testing, and CI/CD integration** from a QA Engineer perspective.

The project simulates common web application security scenarios and demonstrates an end-to-end workflow:

```text
Vulnerability
      ↓
Manual Reproduction
      ↓
Security Test Scenario
      ↓
Automated Playwright Test
      ↓
Security Fix
      ↓
Regression Test
      ↓
Allure Reporting
      ↓
CI/CD Validation
```

The project is designed as a practical QA Engineering portfolio project, with emphasis on validating security controls through reproducible automated tests.

---

## ⚡ Quick Start (Demo)

Requirements: Node.js 22+, a running PostgreSQL with the `psql` client on your PATH (the defaults below match `.env.example`), and Java 17+ only if you want to generate the Allure report. `npm run db:init` creates the Prisma schema and then applies `sql/*.sql` (the `LoginRateLimit` and `RevokedSession` tables).

```bash
git clone https://github.com/archndrx/qa-security-lab.git
cd qa-security-lab
npm install
cp .env.example .env          # then set SESSION_SECRET: openssl rand -hex 32
npm run db:init               # create the schema
npm run db:seed               # deterministic test data
npm run dev                   # http://localhost:3000
```

In a second terminal, with the app running:

```bash
npm test                      # 67 Playwright security tests
npm run allure:generate       # build allure-report/
npm run allure:serve          # http://localhost:8080
```

Demo accounts (seeded): `alice@lab.test` and `bob@lab.test`, password `password123`.
The interactive IDOR challenge is at `http://localhost:3000/challenges/idor`.

---

## ✅ Latest Test Results

| Metric            | Value                                   |
| ----------------- | --------------------------------------- |
| Total tests       | **67**                                  |
| Passed / Failed   | **67 / 0**                              |
| Duration          | 7.6s (5 workers, Chromium/API context)  |
| Last verified run | 2026-12-11                              |
| CI                | GitHub Actions, Allure report uploaded as an artifact |

Allure overview (67 tests, 100% pass rate, one suite per security area):

![Allure overview](docs/screenshots/allure-overview.png)

Allure suites:

![Allure suites](docs/screenshots/allure-suites.png)

Allure graphs:

![Allure graphs](docs/screenshots/allure-graphs.png)

Full written analysis of every scenario: [SECURITY-TEST-REPORT.md](SECURITY-TEST-REPORT.md).

Supporting documentation:

* [Security test cases](docs/test-cases.md): 54 traceable test cases mapped to automated tests
* [IDOR regression proof](docs/idor-regression-proof.md): experiments showing the test suite detects a removed ownership check and an unscoped nested lookup

To get the Allure report from CI, open the latest **Security Tests** workflow run and download the `allure-security-report` artifact (kept 14 days).

---

## 🎯 Project Goals

This project demonstrates how a QA Engineer can:

* Identify common web application security vulnerabilities
* Design positive, negative, boundary, and abuse-case scenarios
* Reproduce security vulnerabilities manually
* Validate API behavior and HTTP responses
* Automate security regression tests with Playwright
* Validate concurrency-related security behavior
* Verify that security fixes remain effective
* Generate Allure security test reports
* Integrate automated security tests into CI/CD
* Create deterministic test data for reliable local and CI execution

---

## 🔐 Security Challenges

### 1. IDOR / Broken Access Control

Tests whether a user can access another user's order by manipulating the order ID.

**Scenario:**

```text
Alice → Order #1
Bob   → Order #3
```

Expected behavior:

```text
Alice → Order #1 → 200 OK
Bob   → Order #1 → 403 Forbidden
Bob   → Order #3 → 200 OK
```

The current user is derived from a signed `qa_session` cookie issued at login. A client-supplied `X-User-ID` header is ignored.

Automated coverage includes:

* Authorized resource access
* Unauthorized resource access
* Missing authentication context (no session)
* Forged `X-User-ID` header
* Invalid resource ID

Test file:

```text
tests/security/idor.spec.ts
```

Result:

**6 passed**

---

### 2. Rate Limit

Tests whether the login endpoint prevents unlimited authentication attempts.

Expected behavior:

```text
Attempt 1–5 → 401 Unauthorized
Attempt 6+   → 429 Too Many Requests
```

The current local implementation uses a threshold of:

```text
5 attempts / 60 seconds
```

The Playwright test verifies that repeated failed login attempts eventually receive HTTP `429`. The limit is tracked per email address and stored in PostgreSQL (`LoginRateLimit`), so it survives server restarts and is shared across server instances. Concurrent attempts for the same email are serialized with an advisory lock. The tests use a unique email per run, so they cannot collide with other tests. A second test fires 10 concurrent failed logins and expects exactly five `401` and five `429`.

Passwords are stored as bcrypt hashes and verified with `bcrypt.compare`.

Test file:

```text
tests/security/rate-limit.spec.ts
```

Result:

**2 passed** (sequential limit, concurrent limit)

> Note: the rate limiter is keyed by email only (not by IP address) and is intentionally simplified for the playground. Expired rows are not purged automatically.

---

### 3. Email Enumeration

Tests whether an attacker can determine whether an email address is registered.

A vulnerable implementation may return different information for existing and non-existing accounts.

The fixed implementation returns a generic response so that account existence is not exposed through the API response.

Expected behavior:

```text
Existing email     → Generic response
Non-existing email → Generic response
```

Test file:

```text
tests/security/email-enumeration.spec.ts
```

Result:

**3 passed** (response comparison, invalid JSON body, invalid email values)

---

### 4. Open Redirect

Tests whether an attacker can manipulate a redirect parameter to redirect users to an external website.

Example attack:

```text
/api/redirect?url=https://evil.example.com
```

The fixed implementation only allows internal relative paths.

Expected behavior:

```text
/dashboard                 → 307 Temporary Redirect
https://evil.example.com  → 400 Bad Request
//evil.example.com        → 400 Bad Request
javascript:alert(1)       → 400 Bad Request
```

Automated coverage includes:

* External URL
* Protocol-relative URL
* JavaScript URL
* Valid internal path
* Missing redirect URL
* Backslash-based external URL (`/\evil.example.com`)
* Ambiguous paths: encoded backslash or slashes (`%5C`, `%2F`), triple slash, whitespace

The validator accepts only paths starting with a single `/`, and rejects `//`, `/\`, encoded `%2f`/`%5c`, control characters and whitespace.

Test file:

```text
tests/security/open-redirect.spec.ts
```

Result:

**7 passed**

---

### 5. Race Condition

Tests whether concurrent coupon redemption requests can bypass a usage limit.

The challenge uses a coupon with:

```text
maxUses = 1
```

Two authenticated users (Alice and Bob, each with their own session) concurrently attempt to redeem the same coupon. The redeeming user comes from the session, not from the request body.

The vulnerable design separates the usage check from the update, allowing multiple requests to observe the same state.

The fixed implementation uses an atomic PostgreSQL update inside a transaction.

Expected behavior:

```text
Request A → 200
Request B → 409
```

The order of the responses is not important. The security invariant is:

```text
successful redemptions <= maxUses
```

The automated test also validates the resulting database state.

Test file:

```text
tests/security/race-condition.spec.ts
```

Result:

**3 passed** (concurrent redemption by two users, repeated redemption after the coupon is fully used, repeated redemption by the same user)

A unique constraint violation (`23505`) on a repeated redemption by the same user is returned as `409 Conflict`.

The race-condition tests create a unique coupon for each execution and clean it up afterward, making them independent from the deterministic application seed.

---

### 6. Finding & Scoring

The playground contains a finding submission and scoring mechanism.

A security finding contains:

* User
* Challenge
* Severity
* Evidence
* Correct/incorrect classification

Findings are submitted and read using the authenticated session user; a `userId` in the request body cannot impersonate another user.

Automated tests verify that:

```text
Correct security finding              → Score 100
Incorrect finding                     → Score 0
Unauthenticated submission            → Rejected
Forged userId                         → Cannot impersonate another user
Result endpoint                       → Latest finding of the session user only
Another user's finding                → Not exposed
Unknown challenge slug                → 404
Invalid severity                      → Rejected
Empty or oversized (>5000) evidence   → Rejected
Client-supplied isCorrect: true       → Ignored (stored as false)
```

Test file:

```text
tests/security/finding.spec.ts
```

Result:

**13 passed**

---

### 7. Mass Assignment

A vulnerable profile update endpoint initially allowed protected attributes such as
`isAdmin` and `isVerified` to be modified through client input.

The vulnerability was reproduced manually and verified against PostgreSQL.
The endpoint was then remediated using an explicit allowlist that updates only
the `name` field.

The endpoint now requires an authenticated session and derives the acting user
from the signed `qa_session` cookie, so a forged `userId` in the body is ignored.

Automated regression tests verify that:

* Protected attributes remain unchanged
* Normal profile updates continue to work
* Alice cannot update Bob by forging `userId`
* A tampered session cookie is rejected (`401`)
* Requests without a valid session are rejected (`401`)
* An expired session cookie is rejected (`401`)
* Empty, whitespace-only, and over-100-character names are rejected (`400`)
* A correctly signed session without a `jti` claim is rejected (`401`)

Each test creates its own temporary user, so the per-email login rate limit never couples tests together.

**Status:** Remediated; 9 regression tests passing.

**Remaining concern:** Sessions are HMAC-signed cookies with server-side revocation on logout
(`RevokedSession`, keyed by the `jti` claim), but there is no rotation or idle timeout. This lab
app must not be treated as production-ready.

---

### 8. Role-based Access Control / Privilege Escalation

`GET /api/admin/users` is restricted to administrators. The acting user comes from the signed
session cookie, and `isAdmin` is read from the database on every request (not from the cookie),
so revoking admin rights takes effect immediately. The response never includes the `password` field.

```text
No session      → 401 Unauthorized
Regular user    → 403 Forbidden
Admin           → 200 OK
```

Automated coverage includes:

* Unauthenticated request is rejected
* Regular user is denied
* Admin can list users, and no row exposes `password` or `passwordHash`
* A valid session for a deleted user is rejected (`401`, "User not found")
* Mass-assignment of `isAdmin` via the profile endpoint does not grant admin access (verified in the database)
* Role downgrade: an admin's **already issued** session gets `403` as soon as `isAdmin` is set to `false`
* Role upgrade: a regular user's already issued session gets `200` as soon as `isAdmin` is set to `true`

The role-change tests reuse one cookie for both requests, so the only thing that changes between them is the role in the database. A controlled experiment that cached the role per session token (the same effect as storing the role inside the token) made both tests fail while the five older RBAC tests still passed.

Test file:

```text
tests/security/rbac.spec.ts
```

Result:

**7 passed**

---

### 9. Nested Object References (Cross-User IDOR)

`GET /api/users/{userId}/orders/{orderId}` exposes an order under its owner. Nested routes need two checks: the parent (`userId`) must be the session user, **and** the child (`orderId`) must belong to that parent. Checking only the parent lets an attacker put another user's order ID under their own user ID:

```text
Bob → /api/users/test-bob/orders/1   (Order #1 belongs to Alice)
```

The vulnerable version returned `200` with Alice's order. The fix scopes the lookup to the parent (`where({ id: orderId, userId })`), so an order that exists but belongs to someone else returns the same `404` as an order that does not exist. Sequential order IDs therefore cannot be used to learn which orders exist.

Expected behavior:

```text
Alice → /api/users/test-alice/orders/1   → 200 OK
Bob   → /api/users/test-bob/orders/1     → 404 Not Found (same body as a missing order)
Bob   → /api/users/test-alice/orders/1   → 403 Forbidden
Bob   → /api/users/test-alice/orders/3   → 403 Forbidden (his own order under Alice's path)
```

Automated coverage includes:

* Owner reads their own order through their own path
* Foreign order nested under the attacker's own user ID
* Foreign order is indistinguishable from a missing order (status and body)
* Another user's ID as the parent, for their order and for the attacker's own order
* Missing session (`401`) and invalid order ID (`400`)

Test file:

```text
tests/security/nested-idor.spec.ts
```

Result:

**7 passed**

---

## 🧪 Automated Security Testing

Security regression tests are implemented using **Playwright**.

Current coverage:

| Area                         |  Tests | Result      |
| ---------------------------- | -----: | ----------- |
| IDOR / Broken Access Control |      6 | PASS        |
| Rate Limit                   |      2 | PASS        |
| Email Enumeration            |      3 | PASS        |
| Open Redirect                |      7 | PASS        |
| Finding & Scoring            |     13 | PASS        |
| Race Condition               |      3 | PASS        |
| Mass Assignment              |      9 | PASS        |
| Sensitive Data Exposure      |      9 | PASS        |
| RBAC / Privilege Escalation  |      7 | PASS        |
| Nested Object References     |      7 | PASS        |
| Findings error handling      |      1 | PASS        |
| **Total**                    | **67** | **67 PASS** |

Run the complete suite (67 tests):

```bash
npx playwright test
```

`npx playwright test tests/security` runs only the 66 tests in the security directory. The findings error-handling test lives in `tests/` and is skipped by that narrower command.

Latest confirmed execution:

```text
Running 67 tests using 5 workers

67 passed (7.6s)
0 failed
```

---

## 📊 Allure Security Reporting

The project uses **Allure** to generate a visual security test report from Playwright results.

Reporting stack:

```text
Playwright
    ↓
allure-playwright
    ↓
allure-results/
    ↓
allure-commandline
    ↓
allure-report/
```

Generate the report:

```bash
npm run allure:generate
```

For local preview, serve the generated static report:

```bash
npm run allure:serve
```

Then open:

```text
http://localhost:8080
```

Generated Allure artifacts are excluded from Git through `.gitignore`. Committed screenshots live in `docs/screenshots/`. In CI the report is uploaded as the `allure-security-report` artifact.

---

## 🔎 Security Test Coverage

| Security Area      | Attack Scenario                        | Expected Result          | Automated |
| ------------------ | -------------------------------------- | ------------------------ | --------- |
| IDOR               | User accesses another user's order     | `403 Forbidden`          | ✅         |
| IDOR               | User accesses own order                | `200 OK`                 | ✅         |
| IDOR               | Missing session                        | `401 Unauthorized`       | ✅         |
| IDOR               | Forged `X-User-ID` header              | `401 Unauthorized`       | ✅         |
| IDOR               | Invalid order ID                       | `400 Bad Request`        | ✅         |
| Rate Limit         | Repeated failed login attempts (DB-backed) | `429 Too Many Requests` | ✅      |
| Rate Limit         | 10 concurrent failed logins            | Exactly 5 × `401`, 5 × `429` | ✅    |
| Email Enumeration  | Existing/non-existing email comparison | Generic response         | ✅         |
| Email Enumeration  | Invalid JSON / non-string email        | `400 Bad Request`        | ✅         |
| Open Redirect      | External URL                           | `400 Bad Request`        | ✅         |
| Open Redirect      | Protocol-relative URL                  | `400 Bad Request`        | ✅         |
| Open Redirect      | JavaScript URL                         | `400 Bad Request`        | ✅         |
| Open Redirect      | Valid internal redirect                | `307 Temporary Redirect` | ✅         |
| Open Redirect      | Missing URL                            | `400 Bad Request`        | ✅         |
| Open Redirect      | Backslash / encoded / whitespace paths | `400 Bad Request`        | ✅         |
| Finding Validation | Correct security finding               | Score `100`              | ✅         |
| Finding Validation | Incorrect finding                      | Score `0`                | ✅         |
| Finding Validation | Client sends `isCorrect: true`         | Ignored, stored `false`  | ✅         |
| Race Condition     | Concurrent coupon redemption           | Only one succeeds        | ✅         |
| Race Condition     | Repeat redemption (same user / used-up coupon) | `409` / rejected  | ✅         |
| Mass Assignment    | Expired session cookie                 | `401 Unauthorized`       | ✅         |
| Mass Assignment    | Signed session without `jti`           | `401 Unauthorized`       | ✅         |
| Mass Assignment    | Empty or over-100-character name       | `400 Bad Request`        | ✅         |
| Mass Assignment    | Modify protected profile attributes    | Protected fields unchanged | ✅       |
| Mass Assignment    | Forge `userId` to update another user  | Other user unchanged     | ✅         |
| Mass Assignment    | Tampered or missing session cookie     | `401 Unauthorized`       | ✅         |
| Finding Validation | Unauthenticated submission / forged `userId` | Rejected / not impersonated | ✅   |
| Sensitive Data Exposure | Successful login response         | No password, hash, or token | ✅      |
| Sensitive Data Exposure | Failed login response             | No sensitive data echoed | ✅         |
| Sensitive Data Exposure | Invalid JSON body                 | `400`, no internal details | ✅       |
| Sensitive Data Exposure | Missing, non-string, or empty login fields | `400 Bad Request` | ✅        |
| Sensitive Data Exposure | Session cookie attributes after login | HttpOnly, SameSite=Lax, Path=/, Max-Age=3600 | ✅ |
| Sensitive Data Exposure | Logout clears the cookie               | Cookie expired           | ✅         |
| Sensitive Data Exposure | Copied session token after logout      | `401` (server-side revocation) | ✅   |
| Finding Validation | Unknown slug, bad severity, empty/oversized evidence | `404` / `400` | ✅      |
| RBAC               | Unauthenticated admin request          | `401 Unauthorized`       | ✅         |
| RBAC               | Regular user calls admin endpoint      | `403 Forbidden`          | ✅         |
| RBAC               | Admin lists users                      | `200 OK`, no passwords   | ✅         |
| RBAC               | Valid session for a deleted user       | `401 Unauthorized`       | ✅         |
| RBAC               | Mass-assign `isAdmin` then call admin  | `403 Forbidden`          | ✅         |
| RBAC               | Admin downgraded, same session reused  | `403 Forbidden`          | ✅         |
| RBAC               | User upgraded, same session reused     | `200 OK`                 | ✅         |
| Nested IDOR        | Own order under own user path          | `200 OK`                 | ✅         |
| Nested IDOR        | Foreign order under own user path      | `404`, same as missing order | ✅     |
| Nested IDOR        | Another user's ID as the parent        | `403 Forbidden`          | ✅         |
| Nested IDOR        | Missing session / invalid order ID     | `401` / `400`            | ✅         |
| Error Handling     | Finding creation fails internally      | Generic `500`, no details | ✅        |

---

## 🔄 Security Regression Strategy

The project follows a repeatable security regression workflow:

```text
Security Risk / Vulnerability
          ↓
Manual Reproduction
          ↓
Security Test Scenario
          ↓
Playwright Automation
          ↓
Application Security Fix
          ↓
Regression Test
          ↓
Allure Report
          ↓
CI/CD Validation
```

The goal is not only to identify a vulnerability once, but to ensure that the corresponding security control continues to work after future code changes.

---

## 🚀 CI/CD

Security tests are executed through **GitHub Actions** on:

* Push
* Pull Request

The CI pipeline performs:

```text
Checkout Repository
        ↓
Setup Node.js
        ↓
Install Dependencies
        ↓
Install Playwright Browsers
        ↓
Start PostgreSQL
        ↓
Initialize Database (Prisma schema)
        ↓
Apply SQL Migrations (sql/*.sql)
        ↓
Seed Deterministic Test Data
        ↓
Start Next.js
        ↓
Probe API Routes (unauthenticated requests must return 401)
        ↓
Run Security Tests (67)
        ↓
Generate Allure Report
        ↓
Upload Allure Report Artifact
```

The CI environment uses deterministic test data so that security tests can run consistently across environments.

The security suite is intended to act as a regression gate against security-related application changes.

---

## 🛠 Tech Stack

### Application

* Next.js 16
* TypeScript
* PostgreSQL
* Prisma ORM

### Testing

* Playwright
* API Testing
* Security Testing
* Regression Testing
* Concurrency Testing

### Security Scenarios

* IDOR / Broken Access Control
* Rate Limiting
* Email Enumeration
* Open Redirect
* Race Condition
* Mass Assignment
* Sensitive Data Exposure
* Role-based Access Control / Privilege Escalation
* Nested Object References (cross-user IDOR)

### Reporting

* Allure Playwright
* Allure Commandline

### DevOps

* Git
* GitHub Actions
* CI/CD

---

## 📁 Project Structure

```text
qa-security-lab/
├── .github/
│   └── workflows/
│       └── security-tests.yml
│
├── src/
│   ├── app/
│   │   └── api/
│   │       ├── admin/
│   │       │   └── users/
│   │       ├── auth/
│   │       │   ├── check-email/
│   │       │   ├── login/
│       │   └── logout/
│   │       ├── challenges/
│   │       │   └── [slug]/
│   │       ├── coupons/
│   │       │   └── redeem/
│   │       ├── findings/
│   │       ├── users/
│   │       │   ├── profile/
│   │       │   └── [userId]/
│   │       │       └── orders/
│   │       │           └── [orderId]/
│   │       ├── orders/
│   │       │   └── [id]/
│   │       └── redirect/
│   │
│   ├── lib/
│   │   ├── findings/
│   │   │   └── handler.ts
│   │   ├── auth.ts
│   │   ├── db.ts
│   │   └── pg.ts
│   │
│   └── prisma/
│       ├── contract.prisma
│       ├── contract.json
│       └── contract.d.ts
│
├── tests/
│   ├── findings-error-handling.spec.ts
│   └── security/
│       ├── config/
│       │   └── test-data.ts
│       ├── helpers/
│       │   ├── security.ts
│       │   └── session.ts
│       ├── email-enumeration.spec.ts
│       ├── finding.spec.ts
│       ├── idor.spec.ts
│       ├── open-redirect.spec.ts
│       ├── mass-assignment.spec.ts
│       ├── nested-idor.spec.ts
│       ├── race-condition.spec.ts
│       ├── rbac.spec.ts
│       ├── rate-limit.spec.ts
│       └── sensitive-data-exposure.spec.ts
│
├── docs/
│   └── screenshots/          # Allure evidence (overview, suites, graphs)
│
├── sql/                      # LoginRateLimit and RevokedSession tables
│   ├── login-rate-limit.sql
│   └── session-revocation.sql
│
├── .env.example
├── SECURITY-TEST-REPORT.md
├── reset-seed.mjs
├── playwright.config.ts
└── prisma.config.ts
```

---

## ⚙️ Getting Started

### Prerequisites

Make sure you have:

* Node.js 22+
* PostgreSQL
* npm
* Java 17+ for Allure Commandline

### 1. Clone the repository

```bash
git clone https://github.com/archndrx/qa-security-lab.git
cd qa-security-lab
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

```bash
cp .env.example .env
```

Set `SESSION_SECRET` in `.env` to a random string of at least 32 characters (`openssl rand -hex 32`). It signs the `qa_session` cookie, and the tests use the same value to sign cookies directly. In CI a random value is generated on every run. Never commit a real secret.

### 4. Initialize the database

```bash
npm run db:init
```

### 5. Seed test data

```bash
npm run db:seed
```

The deterministic seed creates:

```text
Alice
  ├── Order #1 - MacBook
  └── Order #2 - Keyboard

Bob
  ├── Order #3 - Monitor
  └── Order #4 - Mouse

Coupon
  └── DISCOUNT50
```

The race-condition test itself creates an isolated coupon so that it does not depend on the seeded coupon state.

### 6. Start the application

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

### 7. Run security tests

```bash
npm test                    # all 67 tests
npm run test:security       # only the 66 tests in tests/security
```

### 8. Generate Allure report

```bash
npm run allure:generate
```

Login rate-limit counters are stored in PostgreSQL, so they persist across server restarts. Seeded users reset their counter on a successful login, and the rate-limit test uses a fresh email on every run, so repeated suite runs do not interfere with each other. If you manually fail logins for `alice@lab.test` or `bob@lab.test`, wait 60 seconds before rerunning.

---

## 🧩 Test Data

Test data is intentionally deterministic so that automated tests produce consistent results locally and in CI.

```text
Users
├── test-alice
└── test-bob

Orders
├── #1 Alice - MacBook
├── #2 Alice - Keyboard
├── #3 Bob   - Monitor
└── #4 Bob   - Mouse

Challenges
├── test-challenge-idor
├── test-challenge-rate-limit
└── test-challenge-email-enumeration

Coupon
└── DISCOUNT50
```

The race-condition test uses a unique generated coupon per execution and removes it during cleanup.

Seed users share the password `password123`, stored as a bcrypt hash (re-run `node reset-seed.mjs && node seed.mjs` after pulling this change). The mass-assignment tests create and delete their own temporary users.

---

## 📊 QA Perspective

This project treats security testing as part of the QA lifecycle rather than as a completely separate activity.

The testing approach includes:

```text
Security Requirement / Risk
          ↓
Test Scenario
          ↓
Positive / Negative / Edge Cases
          ↓
API Validation
          ↓
Security Regression
          ↓
Automated Reporting
          ↓
CI/CD
```

The project demonstrates practical QA activities such as:

* Security test scenario design
* Positive and negative testing
* API testing
* HTTP status validation
* Authorization testing
* Concurrency testing
* Database state validation
* Security regression testing
* Test data management
* Automated test execution
* Allure reporting
* CI/CD integration

---

## 🗺️ Roadmap

### Completed

* [x] IDOR / Broken Access Control
* [x] Rate Limit
* [x] Email Enumeration
* [x] Open Redirect
* [x] Finding & Scoring
* [x] Race Condition
* [x] Playwright security regression tests
* [x] CI/CD security test execution
* [x] Allure security test reporting
* [x] Mass Assignment
* [x] Role-based Access Control / Privilege Escalation
* [x] Session-based authentication, bcrypt password hashing
* [x] Sensitive Data Exposure

### Planned

* [ ] Expanded API security scenarios
* [ ] Expanded CI security gates
* [ ] Security test evidence and attachments
* [ ] AI-assisted security test generation
* [ ] Automated security test case generation from requirements
* [ ] AI-assisted security test result summarization

---

## ⚠️ Disclaimer

This project is an educational security testing playground.

The vulnerabilities and security scenarios are intentionally simplified for learning and QA automation purposes. It should not be considered a production-ready security implementation.

---

## 👤 Author

Built as a QA Engineering portfolio project focused on:

**Quality Assurance · API Testing · Security Testing · Test Automation · CI/CD · Security Automation**
