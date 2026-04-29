# Campaign Schema Documentation

## Overview

The `Campaign` collection stores metadata and performance summaries for all marketing campaigns.

It acts as the anchor for revenue attribution and engagement analytics.

---

## Core Purpose

- Store campaign metadata
- Track marketing spend
- Aggregate performance metrics
- Support ROI calculations
- Enable channel comparisons

---

## Fields Explained

### organizerId (ObjectId, required, indexed)

Identifies which organizer owns this campaign.

All queries must include this for multi-tenant safety.

---

### name (String, required)

Human-readable campaign name.

Example:

- "Summer Festival Presale"
- "VIP Early Access Email"

---

### type (String, required, indexed)

Specifies campaign channel.

Possible values:

- email
- sms
- whatsapp
- ads
- automation

Used for channel-based reporting.

---

### status (String, indexed)

Lifecycle state of campaign.

Possible values:

- draft
- scheduled
- running
- completed
- paused

Helps manage campaign operations.

---

### channelProvider (String)

Third-party service used.

Examples:

- sendgrid
- twilio
- meta

Allows provider performance comparison.

---

### segmentId (ObjectId)

References the target audience segment.

Used for:

- Audience targeting
- Segment performance comparison

---

### estimatedAudienceSize (Number)

Expected size before sending.

Used for planning.

---

### actualAudienceSize (Number)

Actual number of recipients reached.

Used for deliverability analysis.

---

## Cost Tracking

### cost.amount (Number)

Total campaign spend.

Important for:

- Customer acquisition cost (CAC)
- Return on campaign spend (ROCS)

---

### cost.currency (String)

Currency of campaign spend.

---

## Performance Snapshot

This object stores aggregated results for fast dashboard loading.

### performance.sent

Total messages sent.

---

### performance.delivered

Successfully delivered messages.

---

### performance.opened

Number of opens (email/whatsapp).

---

### performance.clicked

Number of link clicks.

---

### performance.converted

Number of conversions (e.g., purchases).

---

### performance.revenue

Total revenue attributed to campaign.

Used for ROI calculation.

---

## Scheduling Fields

### scheduledAt

When campaign is planned to launch.

---

### startedAt

When campaign execution began.

---

### completedAt

When campaign finished.

Used for lifecycle tracking.

---

## UTM Tracking

### utm.source

Traffic source (e.g., facebook, newsletter).

---

### utm.medium

Marketing medium (e.g., email, cpc).

---

### utm.campaign

UTM campaign identifier.

Supports external analytics tools and attribution models.

---

## Design Principles

- Keep campaign metadata separate from interaction logs
- Store performance snapshots for fast dashboards
- Allow re-aggregation from InteractionLog if needed
- Track cost for ROI and CAC calculations
- Maintain clean multi-tenant isolation

---

## Relationship With InteractionLog

- Each InteractionLog may reference a campaignId
- Revenue events update campaign performance
- Background workers aggregate raw interactions into performance snapshot

Campaign = Metadata + Summary  
InteractionLog = Raw Events
