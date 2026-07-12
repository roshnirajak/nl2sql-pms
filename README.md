# NL2SQL Project Management Assistant

An AI-powered dashboard that allows users to query, analyze, and visualize Project Management System (PMS) database records using natural, plain English. The application automatically translates human questions into optimized, read-only SQL, runs it against the appropriate database, and represents the insights as interactive charts or detailed activity feeds.

---

## 🎨 Visual Preview

### Interactive Chat & Dashboard Visualization
An elegant glassmorphic dashboard showcasing real-time chat with the AI assistant, dynamically generated SQL statements, query metadata, and responsive interactive SVG charts.

![Dashboard Preview](docs/images/dashboard_mockup.png)

### Query Playground & Interactive Results
Review, tweak, and re-run generated queries inside the built-in PostgreSQL code editor with instant tabular dataset feedback.

![Query Playground Preview](docs/images/query_playground.png)

### Safe Read-Only SQL Sandbox
The application intercepts database mutation queries in real-time, enforcing strict read-only access and rejecting modification requests.

![Safe Read-Only Sandbox Preview](docs/images/safe_sandbox.png)

---

## 🚀 Key Features

*   **Natural Language to PostgreSQL**: Instantly translates complex analytical questions like *"Which user has logged the most hours this month?"* or *"List all open critical issues"* into safe PostgreSQL queries.
*   **Contextual Mentions (`@`)**: Narrow queries down to specific records. Type `@` in the chat input to search and select users or tasks from the database, embedding precise references into the AI prompt context.
*   **Dynamic SVG Visualization**: The application analyzes query results and automatically recommends the best visualization style (Bar, Line, or Pie/Donut charts) rendering them with beautiful gradients and interactive tooltips.
*   **Interactive Activity Timelines**: Automatically detects activity/update datasets (such as comments, status history, or time-logs) and renders them as a vertical timeline feed with markdown/HTML-friendly detail cards.
*   **Safe Execution Sandbox**: Strict regex and parser-based validation blocks data modification queries (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, etc.), ensuring databases remain read-only.
*   **SQL Editor & Playground**: Expand the SQL pane below assistant responses to directly inspect, edit, and re-run the queries in real time.
*   **Dual-Database Execution & Failover**: Intelligently tries querying the application metadata database (`app_db`) first and gracefully falls back to the core operational database (`pms_db`) if schemas vary.

---

## 🏗️ System Architecture & Data Flow

The application consists of a React frontend client, a Fastify backend API server, a local Ollama LLM instance, and two PostgreSQL databases.

### Architecture Overview

```text
  ┌─────────────────────────────────────────────────────────────────┐
  │                           React Client                          │
  │             (Chat UI, Auto-complete Mentions, SVG Charts)       │
  └──────────────────────────────┬──────────────────────────────────┘
                                 │ (1) Ask Question (POST /query)
                                 │ (10) Return Insights (JSON)
                                 ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │                        Fastify API Server                       │
  │           (Routes, SQL Refiner, Validator Sandbox, Logger)      │
  └──────────────┬───────────────────────────────┬──────────────────┘
                 │                               │
                 │ (2) Query Schema & Context    │ (4) Prompt LLM for SQL
                 │ (8) Save History & Chats      │ (7) Send Data for Analysis
                 ▼                               ▼
  ┌──────────────────────────────┐┌─────────────────────────────────┐
  │       PostgreSQL Server      ││          Ollama Instance        │
  │                              ││          (qwen2.5-coder:7b)     │
  │  ┌────────────────────────┐  ││                                 │
  │  │         pms_db         │  ││ ┌─────────────────────────────┐ │
  │  │ (Operational Database) │  ││ │  - Translate NL to SQL      │ │
  │  └────────────────────────┘  ││ │  - Summarize Output Rows    │ │
  │                              ││ │  - Recommend SVG Charts     │ │
  │  ┌────────────────────────┐  ││ └─────────────────────────────┘ │
  │  │       nl2sql_app       │  │└─────────────────────────────────┘
  │  │ (App Chats & Metadata) │  │
  │  └────────────────────────┘  │
  └──────────────────────────────┘
```

### Data Flow Execution Steps

1. **User Request**: The user enters a question in the React Chat input (e.g., *"compare workload of @UserA and @UserB"*). The frontend parses inline `@` mentions to package precise entity metadata.
2. **Backend Entry**: The client sends a `POST /query` request to Fastify backend containing the question, project ID, and mention contexts.
3. **Context Assembly**: The backend queries the operational database (`pms_db`) for its columns schema, table relationships, and the specific metadata details of the mentioned users/tasks.
4. **AI Generation (SQL)**: Fastify formats the database schema into a structured text prompt and requests the local Ollama LLM to generate the equivalent SQL query.
5. **Validation Sandbox**: The returned SQL goes through the Validator Sandbox. It checks the AST/query rules ensuring only read-only `SELECT` commands are present. Any mutating queries (`DELETE`, `INSERT`, etc.) are blocked.
6. **Execution & Fallback**: The backend runs the validated SQL against the application database (`nl2sql_app`) first. If that schema fails, it falls back to execution on the operational database (`pms_db`).
7. **AI Analysis & Insights**: The resulting rows are sent back to the LLM (Ollama) along with the original question. Ollama generates a chronological summary and recommends an appropriate dashboard SVG chart configuration (Bar, Line, Pie, or None).
8. **History Logging**: The chat transaction is saved in the application DB (`nl2sql_app`) under `chat_messages` for persistent chat logging.
9. **UI Rendering**: The JSON payload is returned to the React frontend. The dashboard renders:
   - The AI-written narrative summary.
   - An interactive SVG visual chart with responsive tooltips.
   - A paginated data table (or vertical timeline for journal event streams).
   - An editable SQL Code playground.

---

## 🛠️ Technology Stack

### Frontend
- **React 19 & TypeScript**: Component-based user interface structure.
- **Vite**: Ultra-fast hot-reloading development server and bundle compiler.
- **Tailwind CSS v4**: Modern CSS styling system.
- **Zustand**: Fast, lightweight state manager.
- **TanStack React Query**: Server-state caching and fetching synchronization.
- **Axios**: HTTP communication with backend services.
- **React Router DOM**: Layout and multi-view routing.

### Backend
- **Fastify**: High-throughput, low-overhead Node.js web server.
- **Zod**: Type-safe runtime schema parsing and validation.
- **node-postgres (`pg`)**: High-performance PostgreSQL client connection pools.
- **tsx**: Direct execution of TypeScript files during local development.

### Machine Learning
- **Ollama**: Local containerized LLM orchestrator running `llama3.2:latest` (or customized models) for natural language reasoning, SQL conversion, and structured JSON data analysis.

---

## 🚀 Getting Started

Follow these steps to run the application locally on your system.

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher recommended)
- [PostgreSQL](https://www.postgresql.org/) database server
- [Ollama](https://ollama.com/) running locally with the target model pulled:
  ```bash
  ollama pull llama3.2:latest
  ```

---

### Step 1: Database Setup
Make sure you have two databases created in PostgreSQL:
1.  `nl2sql_app`: Stores user conversations, query history, and execution metadata.
2.  `project_management`: Your actual operational database containing project lists, user credentials, tasks, and project history.

---

### Step 2: Backend Configuration & Execution
1.  Navigate to the `backend` directory.
2.  Create your local configuration environment file:
    ```bash
    cp .env.example .env
    ```
3.  Open the newly created `.env` file and adjust database credentials and hosts to match your local setup:
    - Set `PORT=8000`
    - Configure `APP_DATABASE_URL` (or separate `APP_DB_*` credentials) for your app database.
    - Configure `PMS_DATABASE_URL` (or separate `PMS_DB_*` credentials) for your operational PMS database.
    - Double check `OLLAMA_HOST=http://127.0.0.1:11434` and `OLLAMA_MODEL=llama3.2:latest`.
4.  Install backend dependencies:
    ```bash
    npm install
    ```
5.  Start the backend development server:
    ```bash
    npm run dev
    ```
    *The server will initialize the required database tables and index mappings, then begin listening on `http://localhost:8000`.*

---

### Step 3: Frontend Configuration & Execution
1.  Navigate to the `frontend` directory.
2.  Install frontend dependencies:
    ```bash
    npm install
    ```
3.  Start the Vite frontend development server:
    ```bash
    npm run dev
    ```
4.  Open the URL shown in your terminal (usually `http://localhost:5173`) in your browser to begin querying!

---

## 📂 Codebase Reference & Navigation

Below is a folder structure guide and detailed reference table highlighting the critical components of the system to aid code exploration:

```text
nl2sql/
├── backend/                  # Fastify REST backend
│   ├── src/
│   │   ├── ai/               # Ollama configuration and query prompt builders
│   │   ├── db/               # PostgreSQL database connection pool initializers
│   │   ├── routes/           # REST endpoints (query, projects, schema, search)
│   │   └── services/         # Code validation sandbox, SQL rewriter, data analyzer
│   └── .env.example          # Backend configuration settings template
├── frontend/                 # React SPA frontend
│   ├── src/
│   │   ├── components/       # SVG Interactive DataChart visualizer component
│   │   ├── App.tsx           # Dashboard layout, state manager, activity timelines
│   │   └── index.css         # Global styling parameters (light/dark variables)
│   └── package.json          # React, Tailwind, and Zustand configuration files
└── README.md                 # Main workspace documentation
```

| File / Component | Type | Responsibility / Description |
| :--- | :--- | :--- |
| **Backend Core** | | |
| [`backend/src/index.ts`](./backend/src/index.ts) | Entry Point | Fastify server setup, CORS configuration, routing registrations, and DB connection pooling. |
| [`backend/src/routes/query.ts`](./backend/src/routes/query.ts) | Core Route | Manages natural language query translation, LLM prompt generation, query execution, and conversation history updates. |
| [`backend/src/routes/execute-sql.ts`](./backend/src/routes/execute-sql.ts) | Execution Route | Receives custom SQL updates, validates safety rules, and runs the query with dual-database fallback (`app_db` -> `pms_db`). |
| [`backend/src/services/sqlRewriter.ts`](./backend/src/services/sqlRewriter.ts) | Helper Service | Autocorrects query typos, fixes missing columns, and normalizes identifier comparisons. |
| [`backend/src/services/sqlValidator.ts`](./backend/src/services/sqlValidator.ts) | Security Filter | Regex-based protection layer blocking modifying statements (UPDATE, DELETE, etc.) to keep query sandbox read-only. |
| [`backend/src/services/dataAnalyzer.ts`](./backend/src/services/dataAnalyzer.ts) | Analytics Service | Prompts LLM for chronological summary responses and recommends suitable SVG chart configuration parameters. |
| **Frontend Core** | | |
| [`frontend/src/App.tsx`](./frontend/src/App.tsx) | Main Component | Renders the dashboard panels, chat box layout, sidebar filters, user timeline nodes, and dropdown search autocompletes. |
| [`frontend/src/components/DataChart.tsx`](./frontend/src/components/DataChart.tsx) | Visualizer Component | Custom SVG rendering logic for Line, Bar, and Pie charts equipped with coordinate tooltip states. |
