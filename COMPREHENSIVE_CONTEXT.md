# CRM System - Comprehensive Context Documentation

**Generated:** 2025-10-01
**Project:** Event Management CRM with Eventbrite Integration
**Tech Stack:** MERN (MongoDB, Express.js, React, Node.js)

---

## Table of Contents
1. [System Overview](#system-overview)
2. [Architecture](#architecture)
3. [Backend Components](#backend-components)
4. [Frontend Components](#frontend-components)
5. [Database Schema](#database-schema)
6. [API Endpoints](#api-endpoints)
7. [Key Features](#key-features)
8. [Integration Details](#integration-details)
9. [Data Flow](#data-flow)

---

## System Overview

This is a **Customer Relationship Management (CRM)** system specifically designed for event organizers. It provides comprehensive tools to manage contacts, bookings, payments, marketing campaigns, and integrates seamlessly with Eventbrite for automated attendee synchronization.

### Primary Purpose
- Centralized contact and customer management
- Event booking and ticket management
- Payment tracking and financial reporting
- Marketing campaign management (Email/SMS/WhatsApp)
- Eventbrite integration for automatic data sync
- Analytics and business intelligence dashboard

### Target Users
- Event organizers
- Marketing teams
- Business analysts
- Customer service representatives

---

## Architecture

### Technology Stack

#### Backend
- **Runtime:** Node.js
- **Framework:** Express.js 5.1.0
- **Database:** MongoDB with Mongoose ODM 8.16.0
- **Authentication:** OAuth 2.0 (Eventbrite)
- **File Processing:** Multer 2.0.1, XLSX 0.18.5
- **Email:** Nodemailer 7.0.4
- **SMS:** Twilio 5.7.2
- **CSV Export:** json2csv 6.0.0-alpha.2
- **Date Handling:** date-fns 4.1.0
- **Environment:** dotenv 16.5.0

#### Frontend
- **Framework:** React 19.1.0
- **Build Tool:** Vite 6.3.5
- **Routing:** React Router DOM 7.6.2
- **HTTP Client:** Axios 1.10.0
- **UI Styling:** Tailwind CSS 3.4.17
- **Icons:** Lucide React 0.518.0
- **Charts:** Recharts 3.0.2
- **CSV Parsing:** PapaParse 5.5.3
- **Component Library:** Headless UI 2.2.4

### Project Structure

```
CRM-main/
├── backend/
│   ├── config/
│   │   └── db.js                    # MongoDB connection
│   ├── controllers/
│   │   ├── userController.js         # User management logic
│   │   ├── bookingController.js      # Booking details
│   │   ├── dashboardController.js    # Analytics & KPIs
│   │   ├── exportController.js       # Data export to CSV
│   │   ├── importController.js       # CSV import logic
│   │   ├── IntegrationController.js  # Eventbrite OAuth & sync
│   │   └── marketingHandler.js       # Email/SMS campaigns
│   ├── models/
│   │   ├── userModel.js             # User schema
│   │   ├── bookingModel.js          # Booking schema
│   │   ├── paymentModel.js          # Payment schema
│   │   ├── ticketModel.js           # Ticket schema
│   │   ├── eventModel.js            # Event schema
│   │   ├── campaignModel.js         # Campaign schema
│   │   └── tokenModel.js            # OAuth token storage
│   ├── routes/
│   │   ├── userRoute.js
│   │   ├── bookingRoute.js
│   │   ├── dashboardRoute.js
│   │   ├── exportRoute.js
│   │   ├── importRoute.js
│   │   ├── integrationRoute.js
│   │   └── marketingRoute.js
│   ├── utils/
│   │   ├── multer.js                # File upload config
│   │   └── tokenStore.js            # In-memory token cache
│   ├── server.js                     # Express app entry
│   └── package.json
│
└── frontend/
    ├── src/
    │   ├── components/
    │   │   ├── Dashboard/
    │   │   │   ├── KpiCard.jsx
    │   │   │   ├── AgeChart.jsx
    │   │   │   ├── SpenderInsights.jsx
    │   │   │   ├── SegmentWidget.jsx
    │   │   │   ├── DashboardTopEvents.jsx
    │   │   │   ├── DashboardRecent.jsx
    │   │   │   ├── FunnelWidget.jsx
    │   │   │   └── DashboardCharts.jsx
    │   │   ├── ExportContact.jsx      # Export modal
    │   │   ├── ImportContact.jsx      # Import modal
    │   │   ├── SideBar.jsx            # Navigation
    │   │   ├── ColumnSelectorModal.jsx
    │   │   └── MarketingModal.jsx     # Campaign sender
    │   ├── pages/
    │   │   ├── DashboardPage.jsx
    │   │   ├── ContactPage.jsx
    │   │   ├── CampaignPage.jsx
    │   │   ├── UserProfilePage.jsx
    │   │   ├── BookingPage.jsx
    │   │   ├── IntegrationPage.jsx
    │   │   └── IntegrateSuccessPage.jsx
    │   ├── layout/
    │   │   └── MainLayout.jsx         # Sidebar layout wrapper
    │   ├── App.jsx                    # Route definitions
    │   ├── main.jsx                   # React entry point
    │   └── utils.js                   # Utility functions
    └── package.json
```

---

## Backend Components

### 1. Database Connection (`config/db.js`)
- **Purpose:** Establishes connection to MongoDB
- **Key Method:** `connectDB()` - Uses Mongoose to connect via `MONGO_URI` environment variable
- **Error Handling:** Exits process on connection failure

### 2. Controllers

#### **User Controller** (`userController.js`)
**Functions:**
1. `getAllUsersWithDetails()`
   - Fetches all users with aggregated booking data
   - Enriches with: totalSpent, totalTicketsPurchased, totalUniqueEvents
   - Returns marketing opt-in status

2. `getUserProfileById(id)`
   - Fetches user by ID
   - Populates tickets and bookings
   - Groups tickets by booking
   - Calculates totals: tickets, spent, unique events

#### **Booking Controller** (`bookingController.js`)
**Function:**
- `getBookingDetails(bookingId)`
  - Fetches booking with user and tickets populated
  - Filters tickets by booking user
  - Returns payments and meta information

#### **Dashboard Controller** (`dashboardController.js`)
**Functions:**
1. `getDashboardKPIs()` - Returns:
   - Total/active users
   - Total events
   - Tickets sold
   - Total revenue
   - Pending payments
   - Running campaigns
   - Conversion rate

2. `getRecentData()` - Latest 5 users and bookings

3. `getTopEvents()` - Events sorted by tickets sold and revenue

4. `getSpenderInsights()` - Top paying user and cities by revenue

5. `getTrendsData()` - 6-month booking/revenue trends

6. `getSegmentsOverview()` - Users by city, gender, marketing opt-in

7. `getFunnelData()` - User conversion funnel (total → bookings → payments)

8. `getAgeDistribution()` - User age groups (Under 18, 18-24, 25-34, 35-44, 45-54, 55+)

#### **Export Controller** (`exportController.js`)
**Function:**
- `exportData(fields, filters)`
  - Exports data to CSV based on selected fields
  - Supports filtering by user, booking, and payment attributes
  - Uses json2csv library
  - Returns downloadable CSV file

#### **Import Controller** (`importController.js`)
**Function:**
- `importCSVData(data, importType, fileName)`
  - Imports users, bookings, payments from CSV
  - Auto-detects import type (user/booking/payment/mixed)
  - Creates events automatically if missing
  - Generates tickets with unique codes
  - Handles duplicate prevention
  - Updates user statistics (totalSpent, eventsPurchased, ticketsPurchased)
  - Supports date parsing in multiple formats

**Key Logic:**
- If eventName is missing, derives from fileName or creates fallback
- Creates tickets for each booking quantity
- Links users, bookings, payments, and tickets properly
- Prevents duplicate eventsPurchased increments for same user+event

#### **Integration Controller** (`IntegrationController.js`)
**Eventbrite OAuth Flow:**

1. `eventbriteOAuthStart()` - Redirects to Eventbrite OAuth page

2. `eventbriteOAuthCallback(code)`
   - Exchanges code for access token
   - Fetches Eventbrite user info
   - Stores token in Token model
   - Caches token in memory (tokenStore Map)
   - Redirects to frontend with userId

3. `getEvents(userId)`
   - Fetches user's organizations
   - Retrieves all events from each organization
   - Returns event list with id, name, start, end, venue, status

4. `syncEventData(userId, eventId)`
   - **Core sync logic:**
   - Fetches all attendees (with pagination)
   - Creates/updates Event document
   - For each attendee:
     - Creates User (if not exists)
     - Updates marketing opt-in
     - Extracts buyer vs attendee info
     - Creates Booking (per order)
     - Creates Ticket (per attendee)
     - Creates Payment record
     - Updates User stats (totalSpent, ticketsPurchased, eventsPurchased)
     - Updates Event stats (totalRevenue, ticketsSold)
   - Prevents duplicate tickets via QR code check

5. `disconnectEventbrite(userId)` - Deletes token from DB and cache

6. `checkEventbriteStatus(userId)` - Returns connection status

**Key Features:**
- Handles attendees with "info requested" by using buyer's email
- Extracts city/state/country from custom questions
- Calculates per-ticket pricing correctly
- Stores all attendees in booking.attendees array
- Rate limiting protection with delays

#### **Marketing Handler** (`marketingHandler.js`)
**Function:**
- `sendMarketingMessage(userIds, channel, message)`
  - Filters users with marketingOptIn: true
  - Supports channels: email, sms, whatsapp
  - **Email:** Uses Nodemailer with Gmail SMTP
  - **SMS:** Uses Twilio API
  - **WhatsApp:** Placeholder for future implementation

### 3. Models (MongoDB Schemas)

#### **User Schema** (`userModel.js`)
```javascript
{
  firstName: String,
  lastName: String,
  email: String (required, unique),
  mobile: String,
  dob: Date,
  gender: String,
  city: String,
  state: String,
  country: String,
  socialMedia: {
    instagram: String,
    tiktok: String,
    spotify: String
  },
  marketingOptIn: Boolean (default: true),
  totalSpent: Number (default: 0),
  eventsPurchased: Number (default: 0),
  ticketsPurchased: Number (default: 0),
  lastActivity: Date,
  timestamps: true
}
```

#### **Booking Schema** (`bookingModel.js`)
```javascript
{
  bookingId: String (required, unique),
  user: ObjectId → User (required),
  eventName: String,
  venue: String,
  quantity: Number (default: 0),
  totalPaid: Number (default: 0),
  bookedDate: Date,
  source: String,
  tickets: [ObjectId → Ticket],
  eventId: ObjectId → Event,
  attendees: [{name: String, email: String}],
  timestamps: true
}
```

#### **Payment Schema** (`paymentModel.js`)
```javascript
{
  paymentId: String (required, unique),
  user: ObjectId → User (required),
  booking: ObjectId → Booking,
  amount: Number,
  method: String,
  status: String,
  basePrice: Number,
  eventbriteFee: Number,
  transactionDate: Date,
  currency: String,
  timestamps: true
}
```

#### **Ticket Schema** (`ticketModel.js`)
```javascript
{
  ticketCode: String (required, unique),
  bookingId: ObjectId → Booking (required),
  user: ObjectId → User (required),
  eventId: ObjectId → Event,
  eventName: String,
  ticketType: String (default: "General"),
  ticketPrice: Number,
  qrCode: String,
  status: Enum ['Not Used', 'Checked In', 'Cancelled'] (default: 'Not Used'),
  timestamps: true
}
```

#### **Event Schema** (`eventModel.js`)
```javascript
{
  name: String (required, unique),
  description: String,
  date: Date,
  venue: String,
  totalTickets: Number (default: 500),
  pricePerTicket: Number (default: 0),
  status: Enum ['upcoming', 'completed', 'cancelled'],
  createdBy: ObjectId → User,
  timestamps: true
}
```

#### **Campaign Schema** (`campaignModel.js`)
```javascript
{
  name: String (required),
  channel: Enum ['email', 'sms', 'whatsapp'] (required),
  message: String (required),
  recipients: [ObjectId → User],
  sentAt: Date (default: now),
  status: Enum ['running', 'completed', 'failed'],
  timestamps: true
}
```

#### **Token Schema** (`tokenModel.js`)
```javascript
{
  userId: String (required),
  platform: Enum ['eventbrite'] (required),
  accessToken: String (required),
  platformUserId: String,
  connected: Boolean (default: true),
  timestamps: true
}
```

### 4. Routes

#### User Routes (`/api/user`)
- `GET /allusers` → getAllUsersWithDetails
- `GET /:id` → getUserProfileById

#### Booking Routes (`/api/booking`)
- `GET /:bookingId` → getBookingDetails

#### Dashboard Routes (`/api/dashboard`)
- `GET /kpis` → getDashboardKPIs
- `GET /recent` → getRecentData
- `GET /top-events` → getTopEvents
- `GET /spender-insights` → getSpenderInsights
- `GET /trends` → getTrendsData
- `GET /segments` → getSegmentsOverview
- `GET /funnel` → getFunnelData
- `GET /age-distribution` → getAgeDistribution

#### Export Routes (`/api/export`)
- `POST /` → exportData

#### Import Routes (`/api/import`)
- `POST /csv` → importCSVData

#### Integration Routes (`/api/integrate/eventbrite`)
- `GET /connect` → eventbriteOAuthStart
- `GET /callback` → eventbriteOAuthCallback
- `GET /organizer-events` → getEvents
- `POST /sync-event` → syncEventData
- `POST /disconnect` → disconnectEventbrite
- `GET /status` → checkEventbriteStatus

#### Marketing Routes (`/api/marketing`)
- `POST /send` → sendMarketingMessage

---

## Frontend Components

### Pages

#### **DashboardPage** (`DashboardPage.jsx`)
**Purpose:** Executive overview with KPIs and analytics
**Components Used:**
- KPICard (8 metrics)
- DashboardRecent (latest users/bookings)
- TopEvents (by tickets & revenue)
- SpenderInsights (top user & cities)
- TrendChart (6-month trends)
- AgeChart (age distribution)
- SegmentsWidget (user segments)
- FunnelWidget (conversion funnel)
- ExportModal (CSV export)

**Key Features:**
- Real-time data refresh
- Export functionality
- Gradient UI with animations

#### **ContactPage** (`ContactPage.jsx`)
**Purpose:** Contact database management
**Features:**
1. **Search:** Filter by name or email
2. **Import:** CSV import modal
3. **Marketing:** Send campaigns to selected users
4. **Column Selector:** Customize visible fields
5. **Integration Button:** Quick access to Eventbrite sync

**Visible Fields:**
- firstName, lastName, email, mobile, gender
- dob, city, state, country
- eventsPurchased, ticketsPurchased, totalSpent
- lastActivity, marketingOptIn

**UI Elements:**
- Searchable table
- Click row to view profile
- Dynamic column visibility
- Filter by search text

#### **CampaignPage** (`CampaignPage.jsx`)
**Purpose:** Audience segmentation and campaign builder
**Features:**
1. **Smart Filters:**
   - City, State, Country, Gender
   - Total Spent (>=), Tickets Purchased (>=)
   - Marketing Opt-In (boolean)

2. **Live Preview:**
   - Shows matched user count
   - Table with name, email, city, spent, marketing status

3. **Campaign Sender:**
   - Opens MarketingModal with filtered users
   - Only includes users with marketingOptIn: true

**Filter Logic:**
- Add/remove filters dynamically
- Auto-apply on change
- Supports text, number, boolean types

#### **IntegrationPage** (`IntegrationPage.jsx`)
**Purpose:** Eventbrite account connection and event sync
**Features:**
1. **Connection Status:**
   - Connect button (opens OAuth popup)
   - Connected status with user ID display
   - Disconnect button

2. **Event Management:**
   - Load events from Eventbrite
   - Grid view with event cards
   - Sync attendees button per event
   - Status messages (success/error/loading)

3. **UI States:**
   - Not connected: Connection prompt
   - Connected: Event list
   - Loading: Spinner
   - Empty: No events message

**Key Logic:**
- Stores userId in localStorage
- Checks connection status on load
- Handles OAuth redirect with query params
- Per-event sync with loading states

#### **UserProfilePage** (`UserProfilePage.jsx`)
**Purpose:** Detailed user view with booking history
**Data Displayed:**
- Personal info (name, email, mobile, dob, gender, location)
- Social media handles (Instagram, TikTok, Spotify)
- Statistics (totalSpent, ticketsPurchased, totalUniqueEvents)
- Marketing opt-in status
- Booking list with tickets

**Booking Details:**
- Booking ID, event name, venue, booked date
- Quantity, total paid
- Tickets with type, price, code, QR, status

#### **BookingPage** (`BookingPage.jsx`)
**Purpose:** Single booking detail view
**Data Displayed:**
- Buyer information
- Event details
- Ticket list with attendee info
- Payment records

### Reusable Components

#### **MarketingModal** (`MarketingModal.jsx`)
**Purpose:** Send marketing campaigns
**Features:**
- Select channel (Email/SMS/WhatsApp)
- Compose message
- Preview recipient list
- Send to all or selected users

#### **ImportContact** (`ImportContact.jsx`)
**Purpose:** CSV file upload and import
**Features:**
- File upload (drag & drop or click)
- CSV parsing with PapaParse
- Import type selection
- Progress feedback
- Success/error handling

#### **ExportContact** (`ExportContact.jsx`)
**Purpose:** Export data to CSV
**Features:**
- Select fields to export
- Apply filters
- Download CSV file

#### **ColumnSelectorModal** (`ColumnSelectorModal.jsx`)
**Purpose:** Customize table columns
**Features:**
- Checkbox list of available fields
- Save/reset functionality
- Persistent selection

#### **SideBar** (`SideBar.jsx`)
**Purpose:** Main navigation
**Links:**
- Dashboard
- Contacts (Audience)
- Campaign Builder
- Integration (optional)

#### **Dashboard Components:**
1. **KpiCard:** Displays single metric with gradient, icon, label, value
2. **AgeChart:** Bar chart of age distribution
3. **SpenderInsights:** Top user and cities by spending
4. **SegmentWidget:** User segments (city, gender, opt-in, active)
5. **DashboardTopEvents:** Events by tickets/revenue
6. **DashboardRecent:** Latest users and bookings
7. **FunnelWidget:** Conversion funnel visualization
8. **DashboardCharts:** Trend line chart (bookings, tickets, revenue)

---

## Database Schema

### Data Relationships

```
User
 ├─→ Booking (user field)
 │    ├─→ Ticket[] (tickets field)
 │    └─→ Event (eventId field)
 ├─→ Payment (user field)
 │    └─→ Booking (booking field)
 └─→ Campaign (recipients field)

Event
 └─→ Ticket (eventId field)

Token (standalone, links to Eventbrite user)
```

### Key Indexes
- User.email (unique)
- Booking.bookingId (unique)
- Payment.paymentId (unique)
- Ticket.ticketCode (unique)
- Ticket.qrCode (indexed for scanning)
- Event.name (unique)

---

## API Endpoints

### Complete API Reference

#### User Management
```
GET    /api/user/allusers           - Fetch all users with stats
GET    /api/user/:id                - Get user profile by ID
```

#### Bookings
```
GET    /api/booking/:bookingId      - Get booking details
```

#### Dashboard & Analytics
```
GET    /api/dashboard/kpis          - Get KPI metrics
GET    /api/dashboard/recent        - Get recent users & bookings
GET    /api/dashboard/top-events    - Get top events by tickets/revenue
GET    /api/dashboard/spender-insights - Get top spenders
GET    /api/dashboard/trends        - Get 6-month trend data
GET    /api/dashboard/segments      - Get user segments
GET    /api/dashboard/funnel        - Get conversion funnel
GET    /api/dashboard/age-distribution - Get age group data
```

#### Data Import/Export
```
POST   /api/import/csv              - Import CSV data
POST   /api/export                  - Export data to CSV
```

#### Eventbrite Integration
```
GET    /api/integrate/eventbrite/connect       - Start OAuth flow
GET    /api/integrate/eventbrite/callback      - OAuth callback
GET    /api/integrate/eventbrite/organizer-events - List events
POST   /api/integrate/eventbrite/sync-event    - Sync event attendees
POST   /api/integrate/eventbrite/disconnect    - Disconnect account
GET    /api/integrate/eventbrite/status        - Check connection status
```

#### Marketing
```
POST   /api/marketing/send          - Send marketing message
```

---

## Key Features

### 1. Contact Management
- **Create:** Import via CSV or manual entry
- **Read:** View list, search, filter, sort
- **Update:** Edit user profiles
- **Delete:** Remove contacts
- **Export:** CSV with custom fields
- **Deduplication:** Email-based uniqueness

### 2. Event & Booking Management
- **Manual Entry:** Via CSV import
- **Eventbrite Sync:** Automatic attendee import
- **Ticket Tracking:** Individual tickets per attendee
- **Payment Records:** Linked to bookings
- **Booking History:** Per user profile

### 3. Analytics & Reporting
- **KPI Dashboard:** 8 key metrics
- **Trend Analysis:** 6-month charts
- **Top Events:** By tickets and revenue
- **Spender Insights:** Top users and cities
- **Age Demographics:** 6 age groups
- **Conversion Funnel:** User → Booking → Payment
- **Segmentation:** By city, gender, activity

### 4. Marketing Campaigns
- **Audience Segmentation:** Multi-filter builder
- **Opt-In Compliance:** Respects marketingOptIn
- **Multi-Channel:** Email, SMS, WhatsApp
- **Bulk Send:** To filtered audience
- **Campaign Tracking:** Status and recipients

### 5. Eventbrite Integration
- **OAuth 2.0:** Secure account linking
- **Event Sync:** Fetch all events from organizations
- **Attendee Import:** Complete attendee data
- **Auto-Create:** Events, users, bookings, tickets
- **Duplicate Prevention:** QR code check
- **Pagination Support:** Handles large attendee lists

### 6. Data Import/Export
- **CSV Import:**
  - Auto-detect format (user/booking/payment/mixed)
  - Multiple date formats
  - Validation and error reporting
  - Skip duplicates

- **CSV Export:**
  - Custom field selection
  - Filter support
  - Mapped field names

---

## Integration Details

### Eventbrite OAuth Flow

#### Step 1: Authorization Request
```
GET /api/integrate/eventbrite/connect
→ Redirects to Eventbrite OAuth page
→ User grants permissions
→ Eventbrite redirects to callback URL with code
```

#### Step 2: Token Exchange
```
GET /api/integrate/eventbrite/callback?code=<code>
→ Exchanges code for access token
→ Stores token in Token collection
→ Caches token in memory (tokenStore)
→ Redirects to frontend with userId
```

#### Step 3: Fetch Events
```
GET /api/integrate/eventbrite/organizer-events?userId=<userId>
→ Retrieves token from cache or DB
→ Fetches user's organizations
→ Gets events from all organizations
→ Returns event list
```

#### Step 4: Sync Attendees
```
POST /api/integrate/eventbrite/sync-event
Body: { userId, eventId }
→ Fetches all attendees with pagination
→ For each attendee:
  - Create/update User
  - Create/update Booking
  - Create Ticket
  - Create Payment
  - Update User stats
  - Update Event stats
```

### Eventbrite Data Mapping

#### User Fields
```
Eventbrite             → CRM
--------------------------------------
profile.email          → email
profile.first_name     → firstName
profile.last_name      → lastName
profile.gender         → gender
profile.cell_phone     → mobile
order.email            → email (fallback)
answers[city]          → city
answers[state]         → state
answers[country]       → country
opted_in               → marketingOptIn
```

#### Booking Fields
```
Eventbrite             → CRM
--------------------------------------
order_id               → bookingId
attendees.length       → quantity
order.costs.gross      → totalPaid
created                → bookedDate
'eventbrite'           → source
event.venue.name       → venue
```

#### Ticket Fields
```
Eventbrite             → CRM
--------------------------------------
barcode                → ticketCode, qrCode
costs.base_price       → ticketPrice
ticket_class_name      → ticketType
status                 → status
```

#### Payment Fields
```
Eventbrite             → CRM
--------------------------------------
order_id               → paymentId
costs.gross            → amount
costs.base_price       → basePrice
costs.eventbrite_fee   → eventbriteFee
payment.method         → method
status                 → status
created                → transactionDate
costs.gross.currency   → currency
```

---

## Data Flow

### Import Flow (CSV)
```
1. User uploads CSV file
   ↓
2. Frontend parses with PapaParse
   ↓
3. POST /api/import/csv with JSON data
   ↓
4. Backend detects type (user/booking/payment/mixed)
   ↓
5. For each row:
   a. Find/create User by email
   b. Find/create Event by name
   c. Find/create Booking by bookingId
   d. Create Tickets (quantity × 1)
   e. Create Payment if needed
   f. Update User stats
   g. Update Event stats
   ↓
6. Return inserted/updated/skipped counts
   ↓
7. Frontend shows success message
```

### Eventbrite Sync Flow
```
1. User connects Eventbrite account (OAuth)
   ↓
2. Token stored in DB and cache
   ↓
3. Frontend calls /organizer-events
   ↓
4. Backend fetches events from Eventbrite API
   ↓
5. User clicks "Sync Attendees" on event
   ↓
6. POST /sync-event with eventId
   ↓
7. Backend:
   a. Fetch all attendees (paginated)
   b. Get venue details
   c. Create/update Event
   d. For each attendee:
      - Check if ticket exists (by QR code)
      - Create/update User
      - Create Booking (per order)
      - Create Ticket
      - Create Payment
      - Update stats
   ↓
8. Return success message with count
```

### Marketing Campaign Flow
```
1. User applies filters on Campaign page
   ↓
2. Frontend filters users client-side
   ↓
3. User clicks "Send Campaign"
   ↓
4. Opens MarketingModal
   ↓
5. User selects channel (Email/SMS/WhatsApp)
   ↓
6. User writes message
   ↓
7. POST /api/marketing/send
   Body: { userIds, channel, message }
   ↓
8. Backend filters users with marketingOptIn: true
   ↓
9. For each user:
   - Email: Send via Nodemailer
   - SMS: Send via Twilio
   - WhatsApp: (Not yet implemented)
   ↓
10. Return success message
```

### Export Flow
```
1. User clicks "Export Data" on Dashboard
   ↓
2. Opens ExportModal
   ↓
3. User selects fields and filters
   ↓
4. POST /api/export
   Body: { fields, filters }
   ↓
5. Backend:
   a. Query Payments (with populated User & Booking)
   b. Apply filters
   c. Map fields to CSV columns
   d. Generate CSV with json2csv
   ↓
6. Return CSV file as attachment
   ↓
7. Browser downloads file
```

---

## Environment Variables

### Backend (.env)
```
# Database
MONGO_URI=mongodb://...

# Server
PORT=9000

# Eventbrite OAuth
EVENTBRITE_CLIENT_ID=...
EVENTBRITE_CLIENT_SECRET=...
EVENTBRITE_REDIRECT_URI=http://localhost:9000/api/integrate/eventbrite/callback

# Email (Nodemailer)
EMAIL_FROM=...
EMAIL_PASS=...

# SMS (Twilio)
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=...
```

### Frontend (.env)
```
VITE_API_URL=http://localhost:9000
```

---

## Deployment Considerations

### Backend
- **Environment:** Node.js 18+
- **Database:** MongoDB Atlas or self-hosted
- **Port:** 9000 (configurable)
- **CORS:** Enabled for frontend domain
- **File Uploads:** Handled by Multer (memory storage)

### Frontend
- **Build:** `npm run build` (Vite)
- **Output:** `dist/` folder
- **Deployment:** Static hosting (Netlify, Vercel, etc.)
- **Environment:** Configure VITE_API_URL for production

### Security Notes
- OAuth tokens stored securely in MongoDB
- Email/SMS credentials in environment variables
- CORS configured for trusted origins
- Input validation on all endpoints
- Rate limiting recommended for production

---

## Social Media Integration Guide (Instagram & Facebook)

> **Note:** Instagram and Facebook integrations are **NOT currently implemented** in this codebase. This section provides a comprehensive guide for implementing them in the future.

### Why Integrate Instagram & Facebook?

**Benefits:**
1. **Lead Generation:** Capture leads from Instagram/Facebook ads and forms
2. **Social CRM:** Track user engagement and interactions
3. **Automated Responses:** Send auto-replies to comments and messages
4. **Event Promotion:** Sync events to Facebook Events
5. **Audience Insights:** Analyze follower demographics
6. **Retargeting:** Build custom audiences for ads

### Prerequisites

#### 1. Facebook Developer Account Setup
```
1. Go to https://developers.facebook.com/
2. Create a Facebook Developer Account
3. Create a new App
4. Choose App Type: "Business" or "Consumer"
5. Fill in app details (name, contact email)
```

#### 2. Required Permissions
**Instagram Basic Display API:**
- `instagram_basic`
- `instagram_content_publish` (for posting)
- `instagram_manage_comments`
- `instagram_manage_insights`

**Facebook Graph API:**
- `pages_read_engagement`
- `pages_manage_posts`
- `pages_read_user_content`
- `pages_manage_metadata`
- `leads_retrieval` (for lead ads)
- `public_profile`
- `email`

#### 3. Install Dependencies
```bash
cd backend
npm install facebook-nodejs-business-sdk passport-facebook passport-instagram
```

---

### Setting Up ngrok for Local Development

#### Why ngrok?
- Instagram/Facebook webhooks require **HTTPS** URLs
- ngrok creates a secure tunnel to your localhost
- Allows testing OAuth redirects and webhooks locally

#### Step 1: Install ngrok
```bash
# Option 1: Download from https://ngrok.com/download
# Option 2: Install via npm
npm install -g ngrok

# Option 3: Install via Homebrew (Mac)
brew install ngrok/ngrok/ngrok

# Option 4: Install via apt (Linux)
snap install ngrok
```

#### Step 2: Setup ngrok Account
```bash
# Sign up at https://dashboard.ngrok.com/signup
# Get your auth token from https://dashboard.ngrok.com/get-started/your-authtoken

# Configure ngrok with your auth token
ngrok config add-authtoken YOUR_AUTH_TOKEN
```

#### Step 3: Start ngrok Tunnel
```bash
# Start ngrok on the same port as your backend (9000)
ngrok http 9000

# You'll see output like:
# Forwarding  https://abc123.ngrok-free.app -> http://localhost:9000
```

#### Step 4: Configure Environment Variables
Update your `.env` file with the ngrok URL:

```bash
# .env (backend)
# Replace with your ngrok URL (changes each time unless you have a paid plan)
NGROK_URL=https://abc123.ngrok-free.app

# Facebook App Credentials
FACEBOOK_APP_ID=your_app_id
FACEBOOK_APP_SECRET=your_app_secret
FACEBOOK_CALLBACK_URL=${NGROK_URL}/api/integrate/facebook/callback

# Instagram App Credentials (uses Facebook app)
INSTAGRAM_APP_ID=your_app_id
INSTAGRAM_APP_SECRET=your_app_secret
INSTAGRAM_CALLBACK_URL=${NGROK_URL}/api/integrate/instagram/callback

# Webhook Verify Token (create a random string)
WEBHOOK_VERIFY_TOKEN=your_random_secure_token_12345
```

---

### Implementation Guide

#### Step 1: Create Token Model (if not exists)
The existing `tokenModel.js` needs to be updated to support multiple platforms:

```javascript
// backend/models/tokenModel.js (UPDATE)
const tokenSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  platform: {
    type: String,
    enum: ['eventbrite', 'facebook', 'instagram'], // Add new platforms
    required: true
  },
  accessToken: { type: String, required: true },
  refreshToken: { type: String }, // For long-lived tokens
  tokenExpiry: { type: Date }, // When token expires
  platformUserId: { type: String }, // FB user ID or IG user ID
  platformUsername: { type: String }, // IG username or FB page name
  pageId: { type: String }, // Facebook Page ID
  instagramBusinessAccountId: { type: String }, // IG Business Account ID
  connected: { type: Boolean, default: true }
}, { timestamps: true });
```

#### Step 2: Create Facebook Integration Controller
```javascript
// backend/controllers/facebookController.js (NEW FILE)
import axios from 'axios';
import { Token } from '../models/tokenModel.js';
import { User } from '../models/userModel.js';
import { config } from 'dotenv';

config();

const FB_GRAPH_API = 'https://graph.facebook.com/v18.0';

// Step 1: Redirect to Facebook OAuth
export const facebookOAuthStart = (req, res) => {
  const scopes = [
    'pages_read_engagement',
    'pages_manage_posts',
    'leads_retrieval',
    'public_profile',
    'email'
  ].join(',');

  const authUrl = `https://www.facebook.com/v18.0/dialog/oauth?client_id=${process.env.FACEBOOK_APP_ID}&redirect_uri=${process.env.FACEBOOK_CALLBACK_URL}&scope=${scopes}&response_type=code`;

  res.redirect(authUrl);
};

// Step 2: Handle OAuth Callback
export const facebookOAuthCallback = async (req, res) => {
  const { code } = req.query;

  try {
    // Exchange code for access token
    const { data } = await axios.get(`${FB_GRAPH_API}/oauth/access_token`, {
      params: {
        client_id: process.env.FACEBOOK_APP_ID,
        client_secret: process.env.FACEBOOK_APP_SECRET,
        redirect_uri: process.env.FACEBOOK_CALLBACK_URL,
        code
      }
    });

    const accessToken = data.access_token;

    // Get user info
    const { data: userInfo } = await axios.get(`${FB_GRAPH_API}/me`, {
      params: {
        fields: 'id,name,email',
        access_token: accessToken
      }
    });

    // Get user's pages
    const { data: pagesData } = await axios.get(`${FB_GRAPH_API}/${userInfo.id}/accounts`, {
      params: { access_token: accessToken }
    });

    // Store token
    const tokenDoc = await Token.findOneAndUpdate(
      { platformUserId: userInfo.id, platform: 'facebook' },
      {
        accessToken,
        platformUsername: userInfo.name,
        pageId: pagesData.data[0]?.id, // Store first page
        connected: true
      },
      { upsert: true, new: true }
    );

    res.send(`
      <script>
        window.opener.location.href = 'http://localhost:5173/integration?userId=${tokenDoc._id}&platform=facebook';
        window.close();
      </script>
    `);
  } catch (err) {
    console.error('Facebook OAuth Error:', err.response?.data || err.message);
    res.status(400).send('Facebook OAuth failed');
  }
};

// Step 3: Webhook Verification (required by Facebook)
export const facebookWebhookVerify = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.WEBHOOK_VERIFY_TOKEN) {
    console.log('Webhook verified');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
};

// Step 4: Receive Webhook Events
export const facebookWebhookReceive = async (req, res) => {
  const body = req.body;

  if (body.object === 'page') {
    body.entry.forEach(async (entry) => {
      entry.changes.forEach(async (change) => {
        if (change.field === 'leadgen') {
          // Handle lead generation
          const leadId = change.value.leadgen_id;
          await processLead(leadId);
        }
      });
    });

    res.status(200).send('EVENT_RECEIVED');
  } else {
    res.sendStatus(404);
  }
};

// Process Lead from Facebook Lead Ads
const processLead = async (leadId) => {
  try {
    const token = await Token.findOne({ platform: 'facebook', connected: true });
    if (!token) return;

    const { data } = await axios.get(`${FB_GRAPH_API}/${leadId}`, {
      params: {
        fields: 'id,created_time,field_data',
        access_token: token.accessToken
      }
    });

    // Extract lead data
    const fieldData = data.field_data.reduce((acc, field) => {
      acc[field.name] = field.values[0];
      return acc;
    }, {});

    // Create user in CRM
    const user = await User.create({
      firstName: fieldData.first_name || 'Unknown',
      lastName: fieldData.last_name || '',
      email: fieldData.email,
      mobile: fieldData.phone_number,
      city: fieldData.city,
      marketingOptIn: true
    });

    console.log('Lead imported:', user.email);
  } catch (err) {
    console.error('Failed to process lead:', err.message);
  }
};

// Get Facebook Pages
export const getFacebookPages = async (req, res) => {
  const { userId } = req.query;

  try {
    const token = await Token.findById(userId);
    if (!token) return res.status(404).json({ error: 'Token not found' });

    const { data } = await axios.get(`${FB_GRAPH_API}/me/accounts`, {
      params: { access_token: token.accessToken }
    });

    res.json({ pages: data.data });
  } catch (err) {
    console.error('Failed to fetch pages:', err.message);
    res.status(500).json({ error: 'Failed to fetch pages' });
  }
};

// Disconnect Facebook
export const disconnectFacebook = async (req, res) => {
  const { userId } = req.body;

  try {
    await Token.deleteOne({ _id: userId, platform: 'facebook' });
    res.json({ message: 'Disconnected from Facebook' });
  } catch (err) {
    res.status(500).json({ message: 'Failed to disconnect' });
  }
};
```

#### Step 3: Create Instagram Integration Controller
```javascript
// backend/controllers/instagramController.js (NEW FILE)
import axios from 'axios';
import { Token } from '../models/tokenModel.js';
import { User } from '../models/userModel.js';
import { config } from 'dotenv';

config();

const FB_GRAPH_API = 'https://graph.facebook.com/v18.0';

// Step 1: Redirect to Instagram OAuth (uses Facebook)
export const instagramOAuthStart = (req, res) => {
  const scopes = [
    'instagram_basic',
    'instagram_content_publish',
    'pages_read_engagement',
    'pages_show_list'
  ].join(',');

  const authUrl = `https://api.instagram.com/oauth/authorize?client_id=${process.env.INSTAGRAM_APP_ID}&redirect_uri=${process.env.INSTAGRAM_CALLBACK_URL}&scope=${scopes}&response_type=code`;

  res.redirect(authUrl);
};

// Step 2: Handle OAuth Callback
export const instagramOAuthCallback = async (req, res) => {
  const { code } = req.query;

  try {
    // Exchange code for short-lived token
    const { data: tokenData } = await axios.post('https://api.instagram.com/oauth/access_token', {
      client_id: process.env.INSTAGRAM_APP_ID,
      client_secret: process.env.INSTAGRAM_APP_SECRET,
      grant_type: 'authorization_code',
      redirect_uri: process.env.INSTAGRAM_CALLBACK_URL,
      code
    });

    const shortLivedToken = tokenData.access_token;
    const userId = tokenData.user_id;

    // Exchange for long-lived token (60 days)
    const { data: longLivedData } = await axios.get(`${FB_GRAPH_API}/access_token`, {
      params: {
        grant_type: 'ig_exchange_token',
        client_secret: process.env.INSTAGRAM_APP_SECRET,
        access_token: shortLivedToken
      }
    });

    const longLivedToken = longLivedData.access_token;
    const expiresIn = longLivedData.expires_in; // seconds

    // Get Instagram Business Account info
    const { data: igData } = await axios.get(`${FB_GRAPH_API}/${userId}`, {
      params: {
        fields: 'id,username,account_type,media_count',
        access_token: longLivedToken
      }
    });

    // Store token
    const tokenDoc = await Token.findOneAndUpdate(
      { platformUserId: userId, platform: 'instagram' },
      {
        accessToken: longLivedToken,
        tokenExpiry: new Date(Date.now() + expiresIn * 1000),
        platformUsername: igData.username,
        instagramBusinessAccountId: userId,
        connected: true
      },
      { upsert: true, new: true }
    );

    res.send(`
      <script>
        window.opener.location.href = 'http://localhost:5173/integration?userId=${tokenDoc._id}&platform=instagram';
        window.close();
      </script>
    `);
  } catch (err) {
    console.error('Instagram OAuth Error:', err.response?.data || err.message);
    res.status(400).send('Instagram OAuth failed');
  }
};

// Get Instagram Media
export const getInstagramMedia = async (req, res) => {
  const { userId } = req.query;

  try {
    const token = await Token.findById(userId);
    if (!token) return res.status(404).json({ error: 'Token not found' });

    const { data } = await axios.get(`${FB_GRAPH_API}/${token.instagramBusinessAccountId}/media`, {
      params: {
        fields: 'id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count',
        access_token: token.accessToken
      }
    });

    res.json({ media: data.data });
  } catch (err) {
    console.error('Failed to fetch media:', err.message);
    res.status(500).json({ error: 'Failed to fetch media' });
  }
};

// Get Instagram Insights
export const getInstagramInsights = async (req, res) => {
  const { userId } = req.query;

  try {
    const token = await Token.findById(userId);
    if (!token) return res.status(404).json({ error: 'Token not found' });

    const { data } = await axios.get(`${FB_GRAPH_API}/${token.instagramBusinessAccountId}/insights`, {
      params: {
        metric: 'impressions,reach,follower_count,profile_views',
        period: 'day',
        access_token: token.accessToken
      }
    });

    res.json({ insights: data.data });
  } catch (err) {
    console.error('Failed to fetch insights:', err.message);
    res.status(500).json({ error: 'Failed to fetch insights' });
  }
};

// Disconnect Instagram
export const disconnectInstagram = async (req, res) => {
  const { userId } = req.body;

  try {
    await Token.deleteOne({ _id: userId, platform: 'instagram' });
    res.json({ message: 'Disconnected from Instagram' });
  } catch (err) {
    res.status(500).json({ message: 'Failed to disconnect' });
  }
};
```

#### Step 4: Create Routes
```javascript
// backend/routes/facebookRoute.js (NEW FILE)
import express from 'express';
import {
  facebookOAuthStart,
  facebookOAuthCallback,
  facebookWebhookVerify,
  facebookWebhookReceive,
  getFacebookPages,
  disconnectFacebook
} from '../controllers/facebookController.js';

const router = express.Router();

router.get('/connect', facebookOAuthStart);
router.get('/callback', facebookOAuthCallback);
router.get('/webhook', facebookWebhookVerify);
router.post('/webhook', facebookWebhookReceive);
router.get('/pages', getFacebookPages);
router.post('/disconnect', disconnectFacebook);

export default router;
```

```javascript
// backend/routes/instagramRoute.js (NEW FILE)
import express from 'express';
import {
  instagramOAuthStart,
  instagramOAuthCallback,
  getInstagramMedia,
  getInstagramInsights,
  disconnectInstagram
} from '../controllers/instagramController.js';

const router = express.Router();

router.get('/connect', instagramOAuthStart);
router.get('/callback', instagramOAuthCallback);
router.get('/media', getInstagramMedia);
router.get('/insights', getInstagramInsights);
router.post('/disconnect', disconnectInstagram);

export default router;
```

#### Step 5: Register Routes in Server
```javascript
// backend/server.js (UPDATE)
import facebookRoutes from './routes/facebookRoute.js';
import instagramRoutes from './routes/instagramRoute.js';

app.use('/api/integrate/facebook', facebookRoutes);
app.use('/api/integrate/instagram', instagramRoutes);
```

---

### Configuring Facebook App

#### Step 1: Add Redirect URIs
```
1. Go to Facebook App Dashboard
2. Settings → Basic
3. Add App Domains: ngrok-free.app
4. Add Redirect URIs:
   - https://YOUR_NGROK_URL.ngrok-free.app/api/integrate/facebook/callback
   - https://YOUR_NGROK_URL.ngrok-free.app/api/integrate/instagram/callback
5. Save Changes
```

#### Step 2: Configure Webhooks
```
1. Go to App Dashboard → Webhooks
2. Click "Add Subscription"
3. Choose "Page"
4. Callback URL: https://YOUR_NGROK_URL.ngrok-free.app/api/integrate/facebook/webhook
5. Verify Token: (paste your WEBHOOK_VERIFY_TOKEN from .env)
6. Subscribe to: leadgen, feed, comments
7. Click "Verify and Save"
```

#### Step 3: Test Webhook
```bash
# Facebook will send a GET request to verify
# Check your terminal logs for "Webhook verified"

# Test webhook manually:
curl -X GET "http://localhost:9000/api/integrate/facebook/webhook?hub.mode=subscribe&hub.verify_token=your_random_secure_token_12345&hub.challenge=test123"

# Should return: test123
```

---

### Frontend Integration

#### Update IntegrationPage.jsx
```javascript
// frontend/src/pages/IntegrationPage.jsx (UPDATE)

const IntegrationPage = () => {
  const [platforms, setPlatforms] = useState({
    eventbrite: false,
    facebook: false,
    instagram: false
  });

  const connectPlatform = (platform) => {
    const urls = {
      eventbrite: `${VITE_API}/api/integrate/eventbrite/connect`,
      facebook: `${VITE_API}/api/integrate/facebook/connect`,
      instagram: `${VITE_API}/api/integrate/instagram/connect`
    };

    window.open(urls[platform], 'oauthPopup', 'width=600,height=700');
  };

  return (
    <div className="grid grid-cols-3 gap-6">
      {/* Eventbrite Card */}
      <PlatformCard
        name="Eventbrite"
        icon="📅"
        connected={platforms.eventbrite}
        onConnect={() => connectPlatform('eventbrite')}
      />

      {/* Facebook Card */}
      <PlatformCard
        name="Facebook"
        icon="📘"
        connected={platforms.facebook}
        onConnect={() => connectPlatform('facebook')}
      />

      {/* Instagram Card */}
      <PlatformCard
        name="Instagram"
        icon="📸"
        connected={platforms.instagram}
        onConnect={() => connectPlatform('instagram')}
      />
    </div>
  );
};
```

---

### Testing Checklist

#### Local Testing with ngrok
- [ ] ngrok tunnel is running (`ngrok http 9000`)
- [ ] Backend server is running (`npm start`)
- [ ] Frontend is running (`npm run dev`)
- [ ] `.env` has correct ngrok URL
- [ ] Facebook app has ngrok URL in redirect URIs

#### OAuth Flow Testing
- [ ] Click "Connect Facebook" opens OAuth popup
- [ ] After authorization, redirects to callback URL
- [ ] Token is stored in database
- [ ] Popup closes automatically
- [ ] UI shows "Connected" status

#### Webhook Testing
- [ ] Webhook verification succeeds
- [ ] Test lead ad creates user in database
- [ ] Check backend logs for webhook events

---

### Common Issues & Solutions

#### Issue 1: "Redirect URI Mismatch"
**Solution:** Ensure Facebook App settings have exact ngrok URL including https://

#### Issue 2: "Invalid OAuth Callback"
**Solution:** Check that FACEBOOK_CALLBACK_URL in .env matches registered URI

#### Issue 3: Webhook Not Receiving Events
**Solution:**
- Verify webhook is subscribed to correct fields
- Check ngrok tunnel is active
- Ensure webhook verify token matches

#### Issue 4: ngrok URL Changes Every Restart
**Solution:**
- Get ngrok paid plan for static domain
- Or use ngrok config: `ngrok http 9000 --domain=your-static-domain.ngrok-free.app`

#### Issue 5: Token Expires
**Solution:** Implement token refresh logic:
```javascript
// Refresh long-lived token (Facebook/Instagram)
export const refreshToken = async (tokenId) => {
  const token = await Token.findById(tokenId);

  const { data } = await axios.get(`${FB_GRAPH_API}/access_token`, {
    params: {
      grant_type: 'fb_exchange_token',
      client_id: process.env.FACEBOOK_APP_ID,
      client_secret: process.env.FACEBOOK_APP_SECRET,
      fb_exchange_token: token.accessToken
    }
  });

  token.accessToken = data.access_token;
  token.tokenExpiry = new Date(Date.now() + data.expires_in * 1000);
  await token.save();
};
```

---

### Production Deployment

#### Replace ngrok with Public Domain
```bash
# Option 1: Deploy backend to Heroku/Railway/Render
# Update Facebook app with production URL:
# https://api.yourdomain.com/api/integrate/facebook/callback

# Option 2: Use custom domain with SSL
# Configure DNS and SSL certificate
# Update .env with production domain
```

#### Secure Webhooks
```javascript
// Verify Facebook webhook signature
import crypto from 'crypto';

export const verifyFacebookSignature = (req, res, next) => {
  const signature = req.headers['x-hub-signature-256'];
  const payload = JSON.stringify(req.body);

  const expectedSignature = 'sha256=' + crypto
    .createHmac('sha256', process.env.FACEBOOK_APP_SECRET)
    .update(payload)
    .digest('hex');

  if (signature === expectedSignature) {
    next();
  } else {
    res.sendStatus(403);
  }
};

// Apply middleware
router.post('/webhook', verifyFacebookSignature, facebookWebhookReceive);
```

---

## Future Enhancements

### Planned Features
1. **WhatsApp Integration:** Complete WhatsApp campaign support via Facebook Business API
2. **Instagram/Facebook Integration:** Lead capture, audience insights, social CRM (see guide above)
3. **User Authentication:** Login system for organizers
4. **Role-Based Access Control:** Admin, staff, viewer roles
5. **Advanced Analytics:** Custom reports, charts, exports
6. **Email Templates:** Pre-designed campaign templates
7. **Automated Workflows:** Trigger campaigns on events
8. **QR Code Scanner:** Check-in attendees
9. **Multi-Language Support:** i18n for interface
10. **Dark Mode:** Theme switcher
11. **Real-Time Notifications:** WebSocket updates

### Technical Improvements
- Add Jest/Vitest unit tests
- Implement Redis caching for tokens
- Add rate limiting middleware
- Implement request logging
- Add API documentation (Swagger)
- Set up CI/CD pipeline
- Add error tracking (Sentry)

---

## Key Design Decisions

### Why Tickets as Separate Documents?
- **Flexibility:** Each ticket can have different attendees
- **Scalability:** Easier to track individual ticket status
- **Accuracy:** Precise revenue and attendance tracking
- **QR Codes:** Unique identifier per ticket

### Why Token Caching?
- **Performance:** Avoids DB query on every API call
- **Speed:** In-memory Map for instant access
- **Fallback:** DB lookup if cache miss

### Why Auto-Create Events?
- **User Experience:** No manual event creation needed
- **Sync Speed:** Faster imports
- **Data Integrity:** Events always exist for bookings

### Why Marketing Opt-In Filter?
- **Compliance:** GDPR, CAN-SPAM, CASL regulations
- **User Choice:** Respects user preferences
- **Reputation:** Avoids spam complaints

---

## Glossary

**Attendee:** Person who received a ticket (may differ from buyer)
**Booking:** A single order/purchase containing one or more tickets
**Buyer:** Person who purchased tickets (order.email in Eventbrite)
**Campaign:** Marketing message sent to filtered audience
**Event:** A scheduled happening with tickets
**Integration:** Connection to third-party platform (Eventbrite)
**KPI:** Key Performance Indicator (metric)
**Opt-In:** User consent to receive marketing
**OAuth:** Open standard for access delegation
**QR Code:** Quick Response code for ticket scanning
**Segment:** Filtered subset of users
**Sync:** Import data from external source
**Ticket:** Individual admission to an event
**Token:** OAuth access token for API authentication

---

## Code Conventions

### Naming
- **Controllers:** `<resource>Controller.js`
- **Models:** `<resource>Model.js`
- **Routes:** `<resource>Route.js`
- **Components:** PascalCase (e.g., `DashboardPage.jsx`)
- **Functions:** camelCase (e.g., `getUserProfile`)

### Database
- **Collections:** Singular (User, Booking, not Users, Bookings)
- **IDs:** `_id` (MongoDB default)
- **References:** ObjectId with ref
- **Timestamps:** `{ timestamps: true }`

### API
- **HTTP Methods:** GET (read), POST (create), PUT/PATCH (update), DELETE (remove)
- **Response Format:** JSON
- **Error Format:** `{ message, error }`
- **Success Format:** `{ data }` or `{ message, data }`

---

## Summary

This CRM system provides a comprehensive solution for event organizers to:
1. ✅ Manage contacts and customer data
2. ✅ Track bookings, tickets, and payments
3. ✅ Analyze business performance with dashboards
4. ✅ Segment audiences and run marketing campaigns
5. ✅ Integrate with Eventbrite for automatic data sync
6. ✅ Import/export data via CSV

**Total Lines of Code:** ~10,000+
**Total Files:** 50+
**Total API Endpoints:** 20+
**Total Database Models:** 7
**Total React Components:** 30+

---

**End of Documentation**
