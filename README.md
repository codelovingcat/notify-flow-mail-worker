# Team Mail Worker

A full-stack email operations dashboard built for **Turkish Tech Community** to manage transactional and operational email workflows.

Team Mail Worker combines a React-based administration dashboard, an Express API, Supabase/PostgreSQL data storage, a database-backed email queue, reusable HTML templates, and Brevo for email delivery.

The system is designed to centralize email sending, queue management, template administration, delivery history, logging, and sender configuration in a single application.

---

## Overview

Team Mail Worker is the email infrastructure used by Turkish Tech Community to handle both automated and manually triggered email communication.

Instead of sending every message directly from application features, the system can place emails into a persistent queue and process them through a dedicated worker flow.

This approach provides:

* Persistent email queue management
* Retry handling for temporary delivery failures
* Daily sending limits
* Email template management
* Dynamic template placeholders
* Manual email composition
* Recipient search across community members and speakers
* Delivery history
* Sending logs
* Email previews
* Configurable sender identity
* Brevo API integration
* Supabase/PostgreSQL persistence

---

## Features

### Email Queue

Emails can be inserted into a persistent `email_queue` table and processed according to their priority and current delivery state.

Each queue item contains information such as:

* Recipient email
* Recipient name
* Template code
* Template parameters
* Priority
* Status
* Attempt count
* Last attempt time
* Sent time
* Error message
* Brevo message ID
* Creation/update timestamps

Supported queue states:

```text
pending
sent
failed
```

Queue processing prioritizes emails using:

```text
high
medium
low
```

Older messages are processed first within the same priority level.

---

### Retry Handling

The worker keeps track of delivery attempts for every queued email.

Retry behavior is based on the type of Brevo/API failure:

* **HTTP 429:** bounded retry after a definite rate-limit rejection
* **Other definite 4xx rejections:** terminal failure (HTTP 408 requires review)
* **5xx / network errors / timeouts:** uncertain outcome; retain claim for manual review
* Maximum attempts are controlled through the `retry_limit` setting

This prevents permanently invalid requests from being retried indefinitely while still allowing temporary infrastructure failures to recover automatically.

---

### Daily Sending Limit

The worker checks the number of emails sent during the current day before processing the queue.

The configurable daily limit is stored in `email_settings`:

```text
daily_limit
```

The dashboard exposes the current usage and displays the relationship between:

```text
emails sent today / daily limit
```

This helps prevent the queue processor from exceeding the configured sending capacity.

---

## Email Templates

Email templates are stored in the `email_templates` table and can be managed from the dashboard.

Supported operations include:

```text
Create
Read
Update
Delete
```

Templates contain:

* Template name
* Template code
* Optional Brevo template ID
* Subject
* HTML content
* Active/inactive state

### Dynamic Placeholders

Templates support dynamic variables using the following syntax:

```html
{{member_name}}
{{project_name}}
{{event_name}}
{{event_date}}
```

For example:

```html
<h1>Welcome {{member_name}}!</h1>

<p>
You have joined the {{project_name}} project.
</p>
```

During processing, placeholders are replaced using the parameters stored with the queue item.

---

## System Templates

The application defines a set of system-level template codes used by Turkish Tech Community workflows.

Current system templates include:

```text
welcome_member
task_assigned
project_member
department_member
area_member
member_area_assigned
speaker_invite
event_speaker
event_staff_member
announcement_general
announcement_member
birthday_personal
birthday_team
```

System templates are protected from deletion and their template codes cannot be changed because application workflows depend on those identifiers.

---

## Dynamic Email Templating System

The application uses a **custom, lightweight TypeScript template engine** with Mustache-style double-curly-brace syntax for template variables. It does not depend on Mustache, Handlebars, Liquid, or another external template engine.

The implementation lives in [src/lib/templateEngine.ts](src/lib/templateEngine.ts):

* `renderTemplate()` renders the HTML body.
* `renderSubject()` renders the email subject.
* Both use regular-expression-based substitution of `{{variable_name}}` with values from a parameter map, including repeated variables and optional whitespace inside the braces.
* `wrapWithEmailLayout()` applies the shared email layout using configurable sender branding.

### Template variables and data binding

Reusable subjects and HTML bodies are stored in `email_templates`. Each queue item selects a template using `template_code` and supplies runtime values through `email_queue.template_params`.

Example template:

```html
<h1>Aramıza hoş geldin, {{member_name}}!</h1>
<p>Katılım tarihi: {{join_date}}</p>
```

Example runtime parameters:

```json
{
  "member_name": "Deniz",
  "join_date": "10.12.2026"
}
```

The engine substitutes these values into the subject and body before delivery. The same template can therefore be reused for different recipients without modifying its source.

### Template variable contracts

The server-side [template contract](server/lib/templateContract.ts) defines required variables for known producer workflows and discovers additional variables in the stored subject and HTML body. The queue renderer validates active templates and required parameters before rendering; missing or invalid required values cause the queue item to fail rather than sending an incomplete email. The lower-level rendering functions replace unmatched variables with an empty string when called directly.

The dashboard's [PlaceholderHelper](src/components/PlaceholderHelper.tsx) provides a code-defined list of insertable template variables for supported template codes. These lists are currently maintained in TypeScript, not in a separate template-variable catalog table.

The custom renderer supports flat variable substitution rather than the full Mustache language (e.g., sections, loops, or partials). It does not automatically HTML-escape all substitutions; the server contract explicitly escapes values for portal templates and validates their portal URLs.

### Rendering flow

```text
email_templates + email_queue.template_params
    -> Validate template and required variables
    -> Render subject and HTML
    -> Apply shared email layout
    -> Deliver through Brevo
```

---

# Manual Email Sending

The dashboard includes a Gmail-style compose interface for sending emails manually.

The compose flow supports:

* Multiple recipients
* CC recipients
* Internal community members
* Speakers
* External email addresses
* Email templates
* Subject editing
* HTML message content
* Direct sending
* Queue-based sending

### Recipient Search

The recipient component searches Supabase for active:

```text
members
speakers
```

Users can search by:

```text
name
email
```

External addresses can also be entered manually.

For example:

```text
user@example.com
```

Pressing Enter or using a comma can add an external address to the recipient list.

---

# Two Sending Modes

The compose screen supports two different delivery workflows.

## Direct Send

The message is sent immediately through the Express API and Brevo.

Endpoint:

```http
POST /api/compose/send
```

The operation is also recorded in:

```text
manual_emails
```

The response contains per-recipient delivery results and Brevo message IDs.

---

## Queue Send

Instead of sending immediately, the message can be placed into:

```text
email_queue
```

Endpoint:

```http
POST /api/queue/enqueue-manual
```

The queue processor can then process the message according to:

* Priority
* Retry rules
* Daily limits
* Template configuration
* Email system state

This mode is useful when email delivery should be separated from the user action that created the message.

---

# Dashboard

The React dashboard provides a centralized operational interface.

Main sections include:

```text
Dashboard
Compose
Templates
Logs
Settings
```

## Dashboard Metrics

The dashboard displays:

* Pending emails
* Total sent emails
* Total failed emails
* Emails sent today
* Daily sending limit
* Last successful send time

The queue table also supports:

* Status filtering
* Pagination
* Manual sending
* Queue item deletion
* Queue item detail inspection
* Rendered email preview

---

# Queue Details

Individual queue items can be inspected through:

```http
GET /api/queue/:id/detail
```

The endpoint returns the rendered email content together with delivery metadata.

The detail response includes:

```text
id
status
created_at
sent_at
error_message
recipient_email
recipient_name
subject
html_content
```

The dashboard can display the rendered email in an isolated preview frame.

---

# Delivery Logs

Every queue delivery attempt can be recorded in:

```text
email_send_logs
```

Log records contain information such as:

* Queue item ID
* Recipient
* Template code
* Event type
* Attempt number
* Error information
* Brevo message ID
* Timestamp

The dashboard exposes the latest delivery records through the **Logs** panel.

Supported delivery events currently include:

```text
sent
failed
```

---

# Sender Configuration

Sender configuration is stored in the `email_settings` table.

The dashboard provides configuration for:

| Setting           | Description                       |
| ----------------- | --------------------------------- |
| `brevo_api_key`   | Brevo API key                     |
| `sender_email`    | Sender email address              |
| `sender_name`     | Sender display name               |
| `sender_logo_url` | Optional email header logo        |
| `sender_website`  | Optional sender website           |
| `sender_address`  | Optional footer address           |
| `daily_limit`     | Maximum number of emails per day  |
| `retry_limit`     | Maximum delivery attempts         |
| `enabled`         | Enables/disables email processing |

The settings are represented internally by the `EmailSettings` type.

---

# API

The Express backend exposes the following endpoints.

## Health

```http
GET /health
```

Returns a simple service health response:

```json
{
  "ok": true
}
```

---

## Manual Send

```http
POST /api/compose/send
```

Sends an email immediately through Brevo.

---

## Manual Email History

```http
GET /api/compose/history
```

Supports pagination through:

```text
page
limit
```

A history entry can also be deleted:

```http
DELETE /api/compose/history/:id
```

---

## Queue

Add manually composed email messages to the queue:

```http
POST /api/queue/enqueue-manual
```

Send a specific queued email:

```http
POST /api/queue/:id/send
```

Delete a queued email:

```http
DELETE /api/queue/:id
```

Inspect a queued email:

```http
GET /api/queue/:id/detail
```

---

## Templates

List templates:

```http
GET /api/templates
```

Get a template:

```http
GET /api/templates/:id
```

Create a template:

```http
POST /api/templates
```

Update a template:

```http
PATCH /api/templates/:id
```

Delete a template:

```http
DELETE /api/templates/:id
```

Template creation and update operations validate template names, codes, subjects, and HTML content.

---

# Architecture

The project follows a simple full-stack separation:

```text
┌─────────────────────────────────────┐
│           React Dashboard           │
│                                     │
│  Queue │ Compose │ Templates │ Logs │
│                Settings              │
└─────────────────┬───────────────────┘
                  │
                  │ HTTP / Supabase
                  ▼
┌─────────────────────────────────────┐
│          Express API Layer          │
│                                     │
│ composeSend                         │
│ composeHistory                      │
│ queueEnqueueManual                  │
│ queueSend                            │
│ queueDetail                          │
│ templates                            │
└─────────────────┬───────────────────┘
                  │
                  ▼
┌─────────────────────────────────────┐
│            Supabase DB              │
│                                     │
│ email_queue                          │
│ email_templates                      │
│ email_settings                       │
│ email_send_logs                      │
│ manual_emails                        │
│ members                              │
│ speakers                             │
└─────────────────┬───────────────────┘
                  │
                  ▼
┌─────────────────────────────────────┐
│              Brevo API              │
│                                     │
│          Email Delivery             │
└─────────────────────────────────────┘
```

---

# Project Structure

```text
team-mail-worker/
│
├── src/
│   ├── components/
│   │   ├── ComposeEditor.tsx
│   │   ├── ComposeForm.tsx
│   │   ├── MailHistoryTable.tsx
│   │   ├── QueueTable.tsx
│   │   ├── TemplatesPanel.tsx
│   │   ├── TemplateForm.tsx
│   │   ├── TemplatePreview.tsx
│   │   ├── SettingsPanel.tsx
│   │   ├── LogsPanel.tsx
│   │   ├── RecipientInput.tsx
│   │   ├── TriggerButton.tsx
│   │   └── ...
│   │
│   ├── lib/
│   │   ├── templateEngine.ts
│   │   ├── supabaseClient.ts
│   │   ├── useTemplateActions.ts
│   │   └── types.ts
│   │
│   ├── utils/
│   │   └── cn.ts
│   │
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
│
├── server/
│   ├── lib/
│   │   ├── supabase.ts
│   │   ├── brevo.ts
│   │   ├── queueProcessor.ts
│   │   ├── queueWorker.ts
│   │   ├── cronAuthorization.ts
│   │   └── settingsLoader.ts
│   │
│   ├── routes/
│   │   ├── composeSend.ts
│   │   ├── composeHistory.ts
│   │   ├── queueEnqueueManual.ts
│   │   ├── queueSend.ts
│   │   ├── queueDetail.ts
│   │   └── templates.ts
│   │
│   └── index.ts
│
├── IMPLEMENTATION_SUMMARY.md
├── TEMPLATE_UPDATE_GUIDE.md
├── TEMPLATE_UPDATE_QUICK_REF.md
├── TODO.md
├── package.json
├── tsconfig.json
├── vite.config.ts
└── index.html
```

---

# Technology Stack

### Frontend

* React
* TypeScript
* Vite
* Tailwind CSS
* Lucide React

### Backend

* Node.js
* Express
* TypeScript
* TSX

### Data Layer

* Supabase
* PostgreSQL

### Email

* Brevo API

### Validation

* Zod

### HTTP

* Axios
* Fetch API

### Deployment

* Vercel-compatible frontend build
* Express server runtime
* Optional scheduler on the always-on Express host

---

# Local Development

## Requirements

Make sure the following are installed:

* Node.js
* npm
* A Supabase project
* A Brevo account/API key

---

## Installation

Clone the repository:

```bash
git clone https://github.com/oriontechcommunitydev/community-team-mail-worker.git
```

Enter the project:

```bash
cd community-team-mail-worker
```

Install dependencies:

```bash
npm ci
```

---

# Environment Variables

Copy `.env.example` to `.env` for local development, then fill in the values
locally. Never commit the filled file. Install dependencies with `npm ci`;
`node_modules/` and `dist/` are generated locally and are not source files.

| Variable | Location | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Browser build | Public Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Browser build | Public legacy anon key (or publishable key) |
| `SUPABASE_URL` | Express host | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Express host only | Privileged server database access |
| `CRON_SECRET` | Server scheduler only | Scheduled queue authentication |
| `QUEUE_CRON_ENABLED` | Express host | Optional fifteen-minute timer; defaults to false |

The browser and server must point to the same intended Supabase project.
Set both VITE variables in the hosting build environment **before** building the
frontend. There is no hardcoded project fallback. The service-role key, cron
secret and Brevo key must never be prefixed with VITE_ or included in browser
bundles. The Supabase anon/publishable key is public by design; access still
depends on database grants and RLS.

Email-specific configuration currently comes from the restricted `email_settings`
table. Do not expose provider credentials to the browser. Keep the Brevo key
restricted to server access (issues #2/#3).

For the local Express process with Node 22+, load the ignored environment file:

```bash
node --env-file=.env --import tsx server/index.ts
```

In production, configure the server variables in the hosting dashboard and
run `npm start` after `npm ci` and `npm run build`.

## Secret scanning and incident response

The Secret scanning workflow checks tracked files and scans fetched Git
history with Gitleaks on PRs, main pushes and manual runs. Findings are
redacted in logs. Only the known historical public Supabase anon JWT payload
is allowlisted; never allowlist all JWTs, env files, or credentials.

If a real credential is detected, revoke/rotate it at the provider first,
update hosting environment settings, verify service health, then coordinate
any required history cleanup with maintainers. Deleting a file in a new commit
does not erase previous commits. Record the finding and rotation status without
copying credential values into GitHub issues or logs.

See [Gitleaks](https://github.com/gitleaks/gitleaks). Enable the secret-scan
status check as a required check on main if branch protection is available.

---

# Database Configuration

The application expects the following logical tables:

```text
email_settings
email_queue
email_templates
email_send_logs
manual_emails
```

It also integrates with community data stored in:

```text
members
speakers
```

The exact database schema should be configured in the associated Supabase project.

---

# Run the Frontend

Start the Vite development server:

```bash
npm run dev
```

The frontend runs on:

```text
http://localhost:5173
```

During development, Vite proxies `/api` requests to:

```text
http://localhost:3000
```

---

# Run the Express Server

Start the backend:

```bash
node --env-file=.env --import tsx server/index.ts
```

The API server listens on:

```text
http://localhost:3000
```

Health check:

```text
http://localhost:3000/health
```

---

# Production Build

Build the frontend:

```bash
npm run build
```

Start the Express application:

```bash
npm start
```

The Express server serves the generated Vite `dist` directory together with the API routes.

---

# Email Processing Flow

A typical queue-based delivery flow looks like this:

```text
Application
    │
    ▼
Create email
    │
    ▼
email_queue
    │
    ▼
Queue processor
    │
    ├── Check system settings
    ├── Check daily limit
    ├── Select pending messages
    ├── Respect priority
    ├── Resolve template
    ├── Render placeholders
    ├── Wrap email layout
    └── Send through Brevo
             │
             ▼
        ┌───────────┐
        │   Brevo   │
        └─────┬─────┘
              │
       ┌──────┴──────┐
       ▼             ▼
     Success        Error
       │             │
       ▼             ▼
   status=sent    retry / failed
       │             │
       └──────┬──────┘
              ▼
      email_send_logs
```

---

# Template Management Flow

Templates can be managed directly from the dashboard:

```text
Templates
    │
    ├── Create
    ├── Search
    ├── Edit
    ├── Preview
    ├── Activate / Deactivate
    └── Delete
```

The editor supports:

* HTML content
* Subject
* Template code
* Optional Brevo Template ID
* Dynamic placeholders
* Live HTML preview

---

# Documentation

Additional implementation documentation is available in the repository:

### Template Update Guide

```text
TEMPLATE_UPDATE_GUIDE.md
```

Detailed documentation for template CRUD operations and the template API.

### Quick Reference

```text
TEMPLATE_UPDATE_QUICK_REF.md
```

A shorter reference for template-related development.

### Implementation Summary

```text
IMPLEMENTATION_SUMMARY.md
```

Technical summary of the implemented template update functionality.

### TODO

```text
TODO.md
```

Current development tasks and remaining work.

---

# Current Development Notes

The repository contains both frontend and backend implementations, with some operations currently accessing Supabase directly from React while other operations use the Express API.

The queue scheduler runs on the Express host. See [server/README.md](server/README.md) for deployment and migration prerequisites.

---

# Future Improvements

Potential improvements for the project include:

* Moving all queue-processing execution behind a server-side worker endpoint
* Centralizing server-side authorization
* Consolidating direct Supabase access and API access
* Adding automated tests for queue and delivery behavior
* Adding template versioning and rollback support
* Adding email preview/test-send functionality
* Adding delivery analytics
* Adding more granular audit logs
* Improving queue concurrency and locking
* Adding structured logging and monitoring
* Expanding provider support beyond Brevo

---

# Turkish Tech Community

Team Mail Worker is developed as part of the technical infrastructure of **Turkish Tech Community**, supporting community operations and automated communication workflows.

The project focuses on making operational email delivery easier to manage, monitor, and extend while keeping templates and delivery configuration centralized.

---

## Status

Active development.

The architecture and functionality described above reflect the current implementation of the repository.

---

## License

A license has not yet been specified in the repository.


**Queue deployment:** See [server/README.md](server/README.md) for the required shared database migration, server-only queue endpoint and opt-in scheduler. The Vercel cron configuration is removed because it did not route to the Express backend.

## Release and readiness
See [deployment runbook](docs/deployment.md) for CI, health endpoints, scheduler modes and rollout prerequisites. No live deployment is performed by repository CI.
