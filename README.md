# FoodExpress — Smart Food Delivery Management System

**FoodExpress** is a full-stack food delivery management system focused on four core Software Engineering requirements:

1. **Changing Requirements** — Runtime updates to food prices/availability, delivery charges, delivery radius, ETAs, order capacity, cancellation policies, and peak-hour settings without editing source code, backed by a Requirement Change History log and confirmed-order price protection.
2. **Live Order Tracking** — Real-time 8-stage order lifecycle updates via Socket.IO alongside Leaflet.js + OpenStreetMap route visualization and clearly labelled simulated delivery partner movement for demonstration.
3. **Delivery Assignment** — Automated distance-and-workload scoring engine with capacity limits, FCFS pending queue auto-retry, manual assignment/reassignment, and automatic reassignment when partners go offline.
4. **Peak-Time Load Management** — Configurable lunch/dinner peak windows, automatic high-volume peak detection, FCFS order queue, dynamic ETAs, peak surcharge disclosure, API rate limiting, duplicate-order protection, and an isolated **10 / 50 / 100 order Peak-Time Traffic Simulator**.

---

## Technology Stack

| Layer | Stack |
|---|---|
| **Frontend** | React 18, Vite, Tailwind CSS, React Router v6, Socket.IO Client |
| **Maps & Geocoding** | Leaflet.js + OpenStreetMap + Nominatim Reverse Geocoding |
| **Backend** | Node.js, Express.js, Socket.IO, Helmet, Express Rate Limit |
| **Database** | SQLite via Node.js built-in `node:sqlite` (`DatabaseSync`, WAL mode) |
| **Auth & OTP** | JWT, `bcryptjs`, Brevo Transactional Email API (`POST https://api.brevo.com/v3/smtp/email`) |
| **Payments** | Cash on Delivery (independent) + Razorpay Test Mode (HMAC-SHA256 verified) |

---

## Environment Configuration (`backend/.env`)

1. Copy `backend\.env.example` to `backend\.env` (or edit `backend\.env`).
2. Fill in your Brevo Transactional Email API credentials and optional Razorpay Test Mode keys:

```env
BREVO_API_KEY=your-brevo-api-key
BREVO_SENDER_EMAIL=your-verified-sender@example.com
BREVO_SENDER_NAME=FoodExpress

# Optional for Online Payment (Cash on Delivery works independently)
RAZORPAY_KEY_ID=rzp_test_your_key_id
RAZORPAY_KEY_SECRET=your_razorpay_test_secret
```

- **Brevo OTP**: Real 6-digit OTPs are required for Customer Sign Up, Customer Sign In, Admin Sign In, and Forgot Password. OTPs expire in 5 minutes, allow resend after 60 seconds, and limit incorrect attempts. If Brevo credentials are missing, the server returns an explicit configuration error.
- **Razorpay Test Mode**: Test payments do not charge real money. If Razorpay keys are not set, Cash on Delivery continues working independently.

---

## Installation & Initial Admin Setup (Windows PowerShell)

```powershell
# 1. Install backend and frontend dependencies
npm.cmd --prefix backend install
npm.cmd --prefix frontend install

# 2. Initialize catalog, system settings, and demo delivery partners
npm.cmd --prefix backend run seed

# 3. Create the initial Administrator account securely
npm.cmd --prefix backend run create-admin
```

You can also pass flags directly to `create-admin`:
```powershell
npm.cmd --prefix backend run create-admin -- --name "Admin Name" --email "admin@yourdomain.com" --mobile "9876543210" --password "StrongPassword"
```

### Demo Central Hub Managers

Create/update one demo manager account for each Central Hub:

```powershell
npm.cmd --prefix backend run create-hub-manager
```

| Hub | Manager email | Password |
|---|---|---|
| FoodExpress Central Hub - CBD | `cbd.manager@foodexpress.local` | `CbdHub123!` |
| FoodExpress Central Hub - South | `south.manager@foodexpress.local` | `SouthHub123!` |
| FoodExpress Central Hub - North | `north.manager@foodexpress.local` | `NorthHub123!` |
| FoodExpress Central Hub - East | `east.manager@foodexpress.local` | `EastHub123!` |
| FoodExpress Central Hub - West | `west.manager@foodexpress.local` | `WestHub123!` |

Open `http://localhost:5174`, select/log in with the corresponding account, and use the matching hub console.

---

## Starting the Application (Windows PowerShell)

Open two PowerShell terminals in `c:\FoodExpress`:

```powershell
# Terminal 1: Start Backend API & Socket.IO (Port 5000)
npm.cmd --prefix backend run dev
```

```powershell
# Terminal 2: Start Frontend Vite Dev Server (Port 5173)
npm.cmd --prefix frontend run dev
```

- **Customer Storefront**: `http://localhost:5173`
- **Admin Portal Login**: `http://localhost:5173/admin/login`
- **Backend Health Check**: `http://localhost:5000/api/health`

---

## Fresh Installation Behaviour

- Fresh installations start with **0 customers**, **0 orders**, **0 reviews**, and **₹0 revenue**.
- Restaurants, categories, food menus, required system settings, and clearly labelled demonstration delivery partners are initialized automatically without seeding fake customer accounts or dummy orders.
- All new customer registrations, addresses, orders, and payments appear dynamically in real time.

---

## System Diagrams

```mermaid
flowchart LR
  Customer(["Customer Browser\n(GPS + Leaflet + Socket.IO)"]) --> API["Express + Socket.IO Server"]
  Admin(["Admin Portal\n(8-Section Console)"]) --> API
  API --> Brevo["Brevo Email OTP API"]
  API --> Razorpay["Razorpay Test Mode API"]
  API --> SQLite[("SQLite WAL Database")]
```
