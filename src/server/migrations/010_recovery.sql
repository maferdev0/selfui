-- Clave de recuperación del acceso: una sola, de un uso, solo su hash, vence a los 30 minutos.
CREATE TABLE recovery_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- El usuario no distingue mayúsculas al entrar (la comparación completa, también fuera del ASCII, la
-- hace el servidor); esto impide además dos usuarios que solo difieren en mayúsculas ASCII. Con un
-- único usuario la creación del índice no puede fallar. El nombre se guarda como se escribió.
CREATE UNIQUE INDEX users_username_nocase ON users (username COLLATE NOCASE);
