# Hospital Pharmacy KPI Dashboard

Standalone prototype for hospital pharmacy stock, purchase, consumption, bounce and loss analytics.

This app is independent from the Osta/Dipcoin workspace. It does not use their source code, database credentials, or environment files.

## Local Stack

- Next.js full-stack app
- React dashboard UI
- Recharts visualizations
- Excel/CSV upload parser
- Local SQLite database using Node's built-in `node:sqlite`
- Cookie-based local authentication

## Local URL

```text
http://localhost:3000
```

## Demo Users

```text
Ops User
Email: ops@hospital.test
Password: ops123

Manager
Email: manager@hospital.test
Password: manager123
```

## Role Rules

```text
Ops User:
- Upload Excel/CSV files
- View dashboard and analytics
- Edit KPI thresholds
- Download/view reports

Manager:
- View dashboard and analytics
- View alerts and reports
- Cannot upload files
- Cannot edit thresholds
```

## Supported Upload Files

The importer supports the current hospital report format where rows 1-3 are report metadata and row 4 contains the table headers.

```text
Purchase file:
Vendor, GRN Date, Item Code, Item Name, QTY, GRN Amt, ExpireDate

Consumption file:
Location, Item Code, Item Desc, Qty, Return Qty, MRP, QOH, Category

Bounce file:
Date, Hospital No, Doctor Name, Location, OrderDesc, Qty, Remarks
```

## Local Database

```text
data/pharmacy-dashboard.sqlite
```

The imported rows are appended to the same database tables, and each upload is tracked as a separate batch.

## Deployment Direction

For college demo hosting:

```text
Frontend/API: Vercel
Production DB/Auth: Supabase PostgreSQL + Supabase Auth
Code Hosting: GitHub
```

The current prototype uses SQLite for local development. Before public deployment, replace the local DB/auth layer with Supabase tables and Supabase Auth.
