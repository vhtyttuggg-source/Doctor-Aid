# Security Summary

**Reviewed Files**: 17
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Quiz Access Gating | `supabase/schema.sql` | 288 | Any signed-in user could read the entire quiz configuration (including inactive papers, questions, and correct answers) even while pending, rejected, or blocked. | High | Fixed | Added `public.is_approved_user()` (`supabase/schema.sql:105`) and restricted `quiz_configs_select_authenticated` to approved non-blocked users or administrators (`supabase/schema.sql:288`). Re-run `supabase/schema.sql` in the Supabase SQL Editor to apply this rule in Supabase. |
| Quiz API Authorization & Active Paper Filtering | `server.ts`, `api/quiz.ts` | 459, 18 | `GET /api/quiz` verified sign-in and block status, but did not check verification approval or hide admin-deactivated exam papers from learners. | High | Fixed | Enforced `isCallerApprovedUser` / `isUserApproved` (`403` when unapproved) and applied `filterQuizConfigForActivePapers(...)` server-side before returning quiz configs to non-admin callers. |
| Media Upload Signature Verification | `server.ts`, `api/media/upload.ts`, `api/admin/sounds/upload.ts`, `src/services/accessService.ts` | 291, 60, 58, 257 | Upload handlers trusted the HTTP `Content-Type` header without inspecting file header signatures, allowing mismatched files or active markup (`<svg>`, `<script>`, HTML) to be uploaded. | Medium | Fixed | Added `validateMediaPayloadBytes` in `src/utils/security.ts` checking binary container signatures (JPEG, PNG, WebP, WebM, MP4/M4A, MP3, WAV, OGG, AAC) and rejecting markup prefixes across all upload endpoints and client helpers. |
| Verification Media Path Ownership | `src/services/accessService.ts`, `supabase/schema.sql` | 415, 187 | Verification submissions did not validate that `photo_url` and `recording_url` belonged to the caller's own `/api/media/<uid>/...` path. | Medium | Fixed | Enforced `isOwnedMediaPath` before submitting requests and added matching SQL row-level security `photo_url` / `recording_url` ownership prefix checks on insert and resubmit. |
| Cross-Origin Mutation & Upload Rate Limiting | `server.ts`, `api/admin/quiz.ts`, `api/media/upload.ts`, `api/admin/sounds/upload.ts` | 232, 16, 26, 25 | Mutating API endpoints lacked `Origin` host matching, API sliding-window rate throttling, and explicit anti-sniffing/resource-policy headers (`X-Permitted-Cross-Domain-Policies`, `Cross-Origin-Resource-Policy`). | Medium | Fixed | Added `isTrustedOriginHeader` checks (`403` on cross-host `POST`/`PUT`/`DELETE`), sliding-window rate limits (`120/min` API, `30/min` uploads returning `429`), `10MB` import size caps in `QuizTimerManager.tsx`, and aligned HTTP headers in `server.ts` and `vercel.json`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Dependency Vulnerability Scan | `bun.lock` | `bun audit` checked all 343 packages and reported 0 known vulnerabilities. |
| Authentication & Admin Role Checks | `src/middleware/auth.ts`, `api/_lib/vercelBackend.ts` | Bearer tokens are verified via Supabase `auth.getUser(token)`, fail closed on invalid/unverified tokens or blocked status, and restrict admin routes to confirmed admin emails/UIDs. |
| Path Traversal Prevention | `server.ts` | Uploaded media paths enforce strict regex patterns (`ID_PATTERN`, `FILENAME_PATTERN`, `SOUND_FILENAME_PATTERN`) plus resolved-prefix boundary checks (`path.resolve(...).startsWith(... + path.sep)`). |
| Anti-Capture & PII Masking | `src/components/ContentPrivacyShield.tsx`, `src/utils/privacy.ts` | Blocks screenshot/print/copy shortcuts, masks learner name/email in the quiz header, watermarks content, and prevents search indexing. |
| Strict Question Import Validation | `src/utils/quizConfig.ts`, `src/components/admin/QuizTimerManager.tsx` | Parses JSON/CSV question banks strictly, rejects mismatched Basic vs Community uploads, caps imported files at 10MB and 2,000 questions, and enforces timers. |

## PoC Verification

### Unapproved & Inactive-Paper Quiz Access Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Approval Status & Active Paper Enforcement |
| Impact | High |
| Affected File | `server.ts:456`, `api/quiz.ts:18`, `supabase/schema.sql:288` |
| Test Scenario | A newly signed-in OTP user with `status = 'pending'` calls `GET /api/quiz` directly or queries `quiz_configs` while Paper 2 and Classical are deactivated by the admin. |

#### How It Was Fixed
Non-admin callers on `GET /api/quiz` must now pass `isCallerApprovedUser` (`server.ts:459`) or `isUserApproved` (`api/quiz.ts:18`), and any approved learner only receives `filterQuizConfigForActivePapers(config)` containing currently enabled papers. Supabase RLS mirrors this via `public.is_approved_user()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Signed-in pending user sends `GET /api/quiz` with a valid Bearer JWT. | Enters `GET /api/quiz` after `requireAuth` validates identity and non-blocked status (`server.ts:453`). |
| 2 | Handler evaluates `if (!isAdmin)` -> `isCallerApprovedUser(sb, req.user!.uid)` (`server.ts:459`, `src/middleware/auth.ts:134`). | Returns `false` because `access_requests.status` is `'pending'`, responding with `HTTP 403`. |
| 3 | Once approved (`status = 'approved'`), request reaches `filterQuizConfigForActivePapers(resolvedConfig)` (`server.ts:487`, `src/utils/quizConfig.ts:180`). | **Handled Safely** — deactivated papers (`activePaperSlots` / `activePapers = false`) are stripped before JSON serialization. |

#### Conclusion
**Fix Verified** - Pending, rejected, or blocked accounts receive `403`, and approved learners cannot read deactivated exam papers or questions.

### Spoofed Script Payload Disguised as Uploaded Image or Audio

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unrestricted File Upload Content Spoofing |
| Impact | Medium |
| Affected File | `server.ts:291`, `server.ts:685`, `api/media/upload.ts:60`, `src/utils/security.ts:44` |
| Test Scenario | `POST /api/media/upload?kind=photo` with header `Content-Type: image/jpeg` and body `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`. |

#### How It Was Fixed
Added `validateMediaPayloadBytes(kind, rawContentType, bytes)` (`src/utils/security.ts:44`) to check binary container signatures and reject dangerous markup tokens across Express handlers, Vercel functions, and client upload services.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Upload request enters `POST /api/media/upload` with `Content-Type: image/jpeg` and raw `<svg>` payload. | Passes auth and `express.raw` buffer check (`server.ts:285`). |
| 2 | Reaches `validateMediaPayloadBytes(kind, rawContentType, req.body)` (`server.ts:291`, `src/utils/security.ts:52`). | `containsDangerousMarkupPrefix` matches `<svg` / `<script` and rejects mismatched JPEG bytes (`[0xff, 0xd8, 0xff]`). |
| 3 | Handler checks `!byteCheck.valid` (`server.ts:292`). | **Handled Safely** — immediately returns `HTTP 415` without writing to database or `.uploads/`. |

#### Conclusion
**Fix Verified** - Spoofed markup payloads and invalid file signatures are rejected before storage.

### Cross-User Verification Media Path Injection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Media Path Ownership Validation |
| Impact | Medium |
| Affected File | `src/services/accessService.ts:415`, `supabase/schema.sql:187`, `src/utils/security.ts:127` |
| Test Scenario | Authenticated caller `user_123` submits an access request containing `photoUrl: "/api/media/other_user/photo_verify.jpg"`. |

#### How It Was Fixed
`isOwnedMediaPath` enforces that verification photo and recording paths match the caller's own UID prefix and media kind, both in `submitAccessRequest` and in Supabase RLS insert/update policies.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Verification payload enters `submitAccessRequest` (`src/services/accessService.ts:404`). | Reaches ownership guard at lines 414-419. |
| 2 | `isOwnedMediaPath('/api/media/other_user/photo_verify.jpg', 'user_123', 'photo')` evaluates prefix `/api/media/user_123/` (`src/utils/security.ts:137`). | Returns `false`; Supabase RLS `access_requests_insert_own` (`supabase/schema.sql:187`) independently enforces `photo_url like ('/api/media/' || auth.uid()::text || '/photo_%')`. |
| 3 | Client helper throws error; database rejects any direct forged insert. | **Handled Safely** — foreign media URLs cannot be linked to another user's access request. |

#### Conclusion
**Fix Verified** - Users can only attach photo and recording paths belonging to their own account.
