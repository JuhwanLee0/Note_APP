# Email login prerequisites

Apply D1 migrations through 0003 before enabling code requests. Use a distinct AUTH_SECRET for each environment. A private Worker service binding named LOGIN_MAILER receives POST /send-code with JSON fields email, code and expiresAt (Unix milliseconds). The service must send the six-digit code to the specified recipient, keep request bodies out of logs, and return 2xx only on successful acceptance. Missing delivery configuration returns 503. No provider credentials are stored in the repository.

A new request for the same address replaces the last challenge after a 60-second cooldown. Each challenge allows five attempts over five minutes. Local development can opt in via ALLOW_DEV_QUICK_LOGIN=true in .dev.vars on loopback only. Use local storage and a separate development secret.

Old bearer tokens require a new sign-in. Routes to the old shared team-space are blocked because earlier logins assigned every account administrator rights. Review membership and outstanding invites before any migration of that space. Its stored data is preserved. Review previously published pages separately.
