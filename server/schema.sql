-- Idempotent schema: safe to run on every start.
CREATE TABLE IF NOT EXISTS roles (
  id SMALLINT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (name IN ('customer','agent','technician','manager'))
);
INSERT INTO roles VALUES (1,'customer'),(2,'agent'),(3,'technician'),(4,'manager') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  role_id SMALLINT NOT NULL REFERENCES roles(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  phone TEXT,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ticket_categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
INSERT INTO ticket_categories(name) VALUES
  ('Installation'),('Repair'),('Billing'),('Connectivity'),('Product defect'),('Other')
  ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS slas (
  priority TEXT PRIMARY KEY CHECK (priority IN ('low','medium','high','urgent')),
  hours INT NOT NULL CHECK (hours > 0)
);
INSERT INTO slas VALUES ('low',120),('medium',72),('high',24),('urgent',8) ON CONFLICT DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS ticket_no_seq START 1001;
CREATE TABLE IF NOT EXISTS tickets (
  id SERIAL PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE DEFAULT 'TKT-' || lpad(nextval('ticket_no_seq')::text, 6, '0'),
  customer_id INT NOT NULL REFERENCES users(id),
  category_id INT NOT NULL REFERENCES ticket_categories(id),
  priority TEXT NOT NULL REFERENCES slas(priority),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','assigned','in_progress','on_hold','resolved','closed','reopened')),
  technician_id INT REFERENCES users(id),
  due_at TIMESTAMPTZ NOT NULL,
  resolution TEXT,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  reopen_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tickets_customer ON tickets(customer_id);
CREATE INDEX IF NOT EXISTS tickets_technician ON tickets(technician_id);
CREATE INDEX IF NOT EXISTS tickets_status_due ON tickets(status, due_at);

CREATE TABLE IF NOT EXISTS attachments (
  ticket_id INT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  id SERIAL PRIMARY KEY,
  ticket_id INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  technician_id INT NOT NULL REFERENCES users(id),
  assigned_by INT NOT NULL REFERENCES users(id),
  due_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id SERIAL PRIMARY KEY,
  ticket_id INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  internal BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS work_logs (
  id SERIAL PRIMARY KEY,
  ticket_id INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL,
  minutes INT NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS status_history (
  id SERIAL PRIMARY KEY,
  ticket_id INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- cycle = the ticket's reopen_count when rated, so each closure can be rated once.
CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  ticket_id INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  cycle INT NOT NULL,
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ticket_id, cycle)
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ticket_id INT REFERENCES tickets(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read);
