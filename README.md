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

The diagram below details how the frontend client, the Fastify backend server, the PostgreSQL databases, and the local Ollama LLM coordinate to turn a natural language prompt into visual, actionable insights:

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Client UI)
    participant Front as React Frontend
    participant Back as Fastify Backend
    participant LLM as Ollama (Llama 3.2)
    database AppDB as Application DB (Metadata)
    database PMSDB as PMS DB (Operations)

    User->>Front: Enters question (e.g., "List updates for @[Roshni]")
    Front->>Front: Parses and auto-completes mentions (@user, @task)
    Front->>Back: POST /query { question, projectId, mentions }
    Back->>Back: Intent Detection (Safe SELECT verification)
    Back->>PMSDB: Fetch schema information & Inferred relationships
    PMSDB-->>Back: Returns column types & relationships
    Back->>LLM: Generate SQL Prompt (question + schema + mentions)
    LLM-->>Back: Raw SQL statement
    Back->>Back: SQL Rewriter & Column Auto-Correction
    Back->>Back: Validation (re-checks safety rules)
    Back->>AppDB: Execute SQL (Main DB)
    Note over Back,AppDB: If execution fails, fallback to PMS DB
    AppDB-->>Back: Query result rows
    Back->>LLM: Analyze Data Prompt (question + rows)
    LLM-->>Back: JSON (insights summary + chart type recommendation)
    Back->>AppDB: Save Chat Message (user & assistant state)
    Back-->>Front: HTTP Response { sql, rows, source, analysis }
    Front->>Front: State update (saves to active chat history)
    Front->>User: Displays Text Summary, SVG Chart, Interactive Data Table/Activity Timeline
```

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

Below is a map highlighting the critical components of the system to aid code exploration:

### Backend Services & Routes
- [backend/src/index.ts](file:///f:/Projects/nl2sql/backend/src/index.ts): Fastify application entry point, routing initialization, and database handshake.
- [backend/src/routes/query.ts](file:///f:/Projects/nl2sql/backend/src/routes/query.ts): Core query pipeline processing Natural Language questions, compiling prompts, requesting LLM inferences, and executing SQL.
- [backend/src/routes/execute-sql.ts](file:///f:/Projects/nl2sql/backend/src/routes/execute-sql.ts): Direct SQL execution sandbox with query validation and dual-database failover.
- [backend/src/services/sqlRewriter.ts](file:///f:/Projects/nl2sql/backend/src/services/sqlRewriter.ts): Query post-processor that fixes missing columns, normalizes identifier comparisons, and corrects typos.
- [backend/src/services/sqlValidator.ts](file:///f:/Projects/nl2sql/backend/src/services/sqlValidator.ts): Regex-based protection layer blocking modifying statements to keep queries read-only.
- [backend/src/services/dataAnalyzer.ts](file:///f:/Projects/nl2sql/backend/src/services/dataAnalyzer.ts): Formulates analysis summaries and determines suitable SVG dashboard chart dimensions.

### Frontend Components & Views
- [frontend/src/App.tsx](file:///f:/Projects/nl2sql/frontend/src/App.tsx): Primary dashboard shell, chat history state, auto-complete dropdown logic, and vertical timelines.
- [frontend/src/components/DataChart.tsx](file:///f:/Projects/nl2sql/frontend/src/components/DataChart.tsx): Interactive SVG charts engine (Line, Bar, Pie/Donut charts) with built-in custom tooltip handlers.
