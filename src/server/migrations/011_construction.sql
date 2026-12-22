-- «Sitio en construcción» viene encendido. Una instalación que ya publicó algo sigue mostrando su
-- sitio: queda apagado.
INSERT INTO settings (key, value)
  SELECT 'construction', 'false' FROM version_pointers WHERE published_id IS NOT NULL
  ON CONFLICT(key) DO NOTHING;
-- Acceso del dueño al sitio en construcción: enlaces de un uso (`link`) y cookies del host público
-- (`cookie`). Solo hashes. Se borran con la sesión de la consola que los pidió.
CREATE TABLE owner_access (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('link', 'cookie')),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX owner_access_session ON owner_access (session_id);
