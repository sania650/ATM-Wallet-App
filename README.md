# VaultX — ATM & Wallet Simulator

A fully client-side ATM and wallet simulator built with vanilla HTML, CSS, and JavaScript.

## Prerequisites
- Node.js (v16+)
- MySQL (v8+)
## Features

### Users
Three pre-loaded users, each with their own PIN and balance:
| User  | PIN  | Starting Balance |
|-------|------|-----------------|
| Alice | 1234 | $2,500.00        |
| Bob   | 5678 | $1,200.00        |
| Carol | 9012 | $850.00          |




## Setup (3 steps)

### Step 1 — Create the database
Open MySQL and run:
```sql
source schema.sql;
```
Or paste the contents of `schema.sql` into MySQL Workbench / phpMyAdmin.
MYSQL DB NAME: vaultx
tables: users,transactions
---

### Step 2 — Configure your database password
Open `.env` and update your MySQL credentials:
```
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_actual_password
DB_NAME=vaultx
PORT=3000
```

---

### Step 3 — Install dependencies & start
```bash
npm install
npm start   -   is typically used to run your application in production mode after it has been built. 
```

Then open your browser at:
```
http://localhost:3000
```

---



## API Endpoints

| Method | Route                        | Description              |
|--------|------------------------------|--------------------------|
| GET    | /api/users                   | List all users           |
| POST   | /api/login                   | Verify PIN, return user  |
| POST   | /api/users                   | Create new user          |
| POST   | /api/deposit                 | Deposit funds            |
| POST   | /api/withdraw                | Withdraw funds           |
| POST   | /api/transfer                | Transfer between users   |
| GET    | /api/transactions/:userId    | Get transaction history  |

---

## Project Structure
```
atm-wallet-fullstack/
├── server.js          ← Express server + all API routes
├── schema.sql         ← MySQL schema + seed data
├── package.json
├── .env               ← DB credentials (never commit this)
└── public/
    ├── index.html
    ├── css/style.css
    └── js/app.js
```

## For development (auto-restart on file changes)
```bash
npm run dev   -   is used to start your application in development mode. 
```