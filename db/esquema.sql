-- PULSE · WellPeak — esquema MySQL 8.0.16 o superior (utf8mb4)
-- Se aplica con:  npm run db:migrar
-- (también funciona con:  mysql -u root -p pulse < db/esquema.sql)

SET NAMES utf8mb4;

-- ---------- Cuentas de acceso ----------
-- La contraseña (hash bcrypt) vive aquí, separada de los datos del perfil.
CREATE TABLE IF NOT EXISTS usuarios (
  id         CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  correo     VARCHAR(255) NOT NULL UNIQUE,
  hash       VARCHAR(100) NOT NULL,
  confirmado TINYINT(1)   NOT NULL DEFAULT 1,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Enlaces de un solo uso: confirmar correo, recuperar contraseña, invitación
CREATE TABLE IF NOT EXISTS tokens (
  id         CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  usuario_id CHAR(36)    NOT NULL,
  tipo       ENUM('confirmar','recuperar','invitar') NOT NULL,
  hash       CHAR(64)    NOT NULL UNIQUE,          -- sha256 del token enviado por correo
  expira     DATETIME(3) NOT NULL,
  usado      TINYINT(1)  NOT NULL DEFAULT 0,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Contenido ----------
CREATE TABLE IF NOT EXISTS cuestionarios (
  id            CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  codigo        VARCHAR(60)  UNIQUE,                -- p. ej. CLIMA1, BASE, M01 (lo usa el importador)
  nombre        VARCHAR(255) NOT NULL,
  tipo          ENUM('clima','base','modulo','evento') NOT NULL,
  instrucciones TEXT,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS reactivos (
  id              CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  cuestionario_id CHAR(36)    NOT NULL,
  orden           INT         NOT NULL,
  tipo            ENUM('likert','multiple','abierta') NOT NULL,
  texto           TEXT        NOT NULL,
  opciones        JSON,                               -- ["Opción A", "Opción B", ...] para 'multiple'
  correcta        INT,                                -- índice 0..n-1; sólo evaluaciones de módulo
  dimension       VARCHAR(100),                       -- dimensión de clima para 'likert'
  msg_acierto     TEXT,                               -- retroalimentación al acertar (Excel col. L)
  msg_error       TEXT,                               -- retroalimentación general al fallar (col. M)
  msg_opciones    JSON,                               -- mensaje por opción elegida (cols. N–R), mismo índice que opciones
  UNIQUE KEY (cuestionario_id, orden),
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS programas (
  id                    CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  nombre                VARCHAR(255) NOT NULL,
  objetivo              TEXT,
  base_cuestionario_id  CHAR(36),
  estado                ENUM('Borrador','Publicado','Archivado') NOT NULL DEFAULT 'Borrador',
  created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (base_cuestionario_id) REFERENCES cuestionarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS modulos (
  id              CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  programa_id     CHAR(36)     NOT NULL,
  orden           INT          NOT NULL,
  titulo          VARCHAR(255) NOT NULL,
  duracion_min    INT,
  intro           TEXT,
  video_path      VARCHAR(500),   -- ruta dentro de almacen/contenido
  pdf_path        VARCHAR(500),
  pdf_nombre      VARCHAR(255),
  evaluacion_id   CHAR(36),
  UNIQUE KEY (programa_id, orden),
  FOREIGN KEY (programa_id)   REFERENCES programas(id)      ON DELETE CASCADE,
  FOREIGN KEY (evaluacion_id) REFERENCES cuestionarios(id)  ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Clientes ----------
CREATE TABLE IF NOT EXISTS empresas (
  id                 CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  nombre             VARCHAR(255) NOT NULL,
  sigla              VARCHAR(20),
  color              VARCHAR(20)  NOT NULL DEFAULT '#1F6F78',
  logo_url           VARCHAR(500),
  codigo             VARCHAR(60)  NOT NULL UNIQUE,    -- código de registro para colaboradores
  contacto           VARCHAR(255),
  estado             VARCHAR(100) NOT NULL DEFAULT 'Diagnóstico por iniciar',
  programa_id        CHAR(36),                         -- obsoleto: los cursos se asignan en empresa_programas
  programa_liberado  TINYINT(1)   NOT NULL DEFAULT 0, -- obsoleto: la liberación es por área (empresa_programa_areas)
  mensaje_escuchamos TEXT,                             -- «Lo que escuchamos», al cerrar el diagnóstico
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (programa_id) REFERENCES programas(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS areas (
  id           CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  empresa_id   CHAR(36)     NOT NULL,
  nombre       VARCHAR(255) NOT NULL,
  responsable  VARCHAR(255),
  UNIQUE KEY (empresa_id, nombre),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cursos que adquiere la empresa. Cada curso se aplica (y se libera) por área, con los módulos que elija la empresa.
CREATE TABLE IF NOT EXISTS empresa_programas (
  empresa_id  CHAR(36)    NOT NULL,
  programa_id CHAR(36)    NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (empresa_id, programa_id),
  FOREIGN KEY (empresa_id)  REFERENCES empresas(id)  ON DELETE CASCADE,
  FOREIGN KEY (programa_id) REFERENCES programas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Áreas a las que se aplica un curso adquirido; el colaborador lo ve sólo si su área está liberada
CREATE TABLE IF NOT EXISTS empresa_programa_areas (
  empresa_id  CHAR(36)    NOT NULL,
  programa_id CHAR(36)    NOT NULL,
  area_id     CHAR(36)    NOT NULL,
  liberado    TINYINT(1)  NOT NULL DEFAULT 0,
  PRIMARY KEY (empresa_id, programa_id, area_id),
  FOREIGN KEY (empresa_id, programa_id) REFERENCES empresa_programas(empresa_id, programa_id) ON DELETE CASCADE,
  FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Módulos del curso que lleva cada área
CREATE TABLE IF NOT EXISTS empresa_programa_modulos (
  empresa_id  CHAR(36) NOT NULL,
  programa_id CHAR(36) NOT NULL,
  area_id     CHAR(36) NOT NULL,
  modulo_id   CHAR(36) NOT NULL,
  PRIMARY KEY (empresa_id, programa_id, area_id, modulo_id),
  KEY (modulo_id),
  FOREIGN KEY (empresa_id, programa_id, area_id) REFERENCES empresa_programa_areas(empresa_id, programa_id, area_id) ON DELETE CASCADE,
  FOREIGN KEY (modulo_id) REFERENCES modulos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS empresa_diagnostico (
  empresa_id      CHAR(36) NOT NULL,
  cuestionario_id CHAR(36) NOT NULL,
  orden           INT      NOT NULL DEFAULT 1,
  PRIMARY KEY (empresa_id, cuestionario_id),
  FOREIGN KEY (empresa_id)      REFERENCES empresas(id)       ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS eventos (
  id                 CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  empresa_id         CHAR(36)     NOT NULL,
  nombre             VARCHAR(255) NOT NULL,
  fecha              DATE,
  lugar              VARCHAR(255),
  cuestionario_id    CHAR(36),
  despues_de_modulo  CHAR(36),
  FOREIGN KEY (empresa_id)        REFERENCES empresas(id)       ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id)   REFERENCES cuestionarios(id)  ON DELETE SET NULL,
  FOREIGN KEY (despues_de_modulo) REFERENCES modulos(id)        ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Personas ----------
CREATE TABLE IF NOT EXISTS perfiles (
  id                CHAR(36)     NOT NULL PRIMARY KEY,
  rol               ENUM('superadmin','consultor','editor','colaborador') NOT NULL DEFAULT 'colaborador',
  nombre            VARCHAR(255),
  apellido          VARCHAR(255),
  correo            VARCHAR(255),
  empresa_id        CHAR(36),
  area_id           CHAR(36),
  puesto            VARCHAR(255),
  estado            ENUM('Activo','Invitado','Suspendido') NOT NULL DEFAULT 'Activo',
  aviso_aceptado_at DATETIME(3),
  aviso_version     VARCHAR(20),                      -- versión del aviso de privacidad aceptada (p. ej. 2026-12-16)
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY (empresa_id, area_id),
  FOREIGN KEY (id)         REFERENCES usuarios(id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE SET NULL,
  FOREIGN KEY (area_id)    REFERENCES areas(id)    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Empresas asignadas a consultores / editores
CREATE TABLE IF NOT EXISTS staff_empresas (
  perfil_id  CHAR(36) NOT NULL,
  empresa_id CHAR(36) NOT NULL,
  PRIMARY KEY (perfil_id, empresa_id),
  FOREIGN KEY (perfil_id)  REFERENCES perfiles(id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Recursos ----------
CREATE TABLE IF NOT EXISTS recursos (
  id          CHAR(36)     NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  nombre      VARCHAR(255) NOT NULL,
  tipo        ENUM('pdf','video','enlace','texto','imagen','plantilla') NOT NULL,
  path        VARCHAR(500),             -- archivo en almacen/contenido
  url         VARCHAR(1000),            -- para enlaces
  empresa_id  CHAR(36),                 -- NULL = todas
  area_id     CHAR(36),                 -- NULL = toda la empresa
  publicado   TINYINT(1)   NOT NULL DEFAULT 0,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE,
  FOREIGN KEY (area_id)    REFERENCES areas(id)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Actividad ----------
CREATE TABLE IF NOT EXISTS respuestas (
  id              CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  perfil_id       CHAR(36)    NOT NULL,
  cuestionario_id CHAR(36)    NOT NULL,
  valores         JSON        NOT NULL,           -- { "<reactivo_id>": 4 | 1 | "texto" }
  empresa_id      CHAR(36),                       -- copia al enviar
  area_id         CHAR(36),
  evento_id       CHAR(36),
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY (perfil_id, cuestionario_id),
  KEY (empresa_id, cuestionario_id),
  FOREIGN KEY (perfil_id)       REFERENCES perfiles(id)      ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id)      REFERENCES empresas(id)      ON DELETE SET NULL,
  FOREIGN KEY (area_id)         REFERENCES areas(id)         ON DELETE SET NULL,
  FOREIGN KEY (evento_id)       REFERENCES eventos(id)       ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS borradores (
  perfil_id       CHAR(36)    NOT NULL,
  cuestionario_id CHAR(36)    NOT NULL,
  idx             INT         NOT NULL DEFAULT 0,
  valores         JSON        NOT NULL,
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (perfil_id, cuestionario_id),
  FOREIGN KEY (perfil_id)       REFERENCES perfiles(id)      ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS avance (
  perfil_id     CHAR(36)    NOT NULL,
  modulo_id     CHAR(36)    NOT NULL,
  estado        VARCHAR(30) NOT NULL DEFAULT 'completado',
  completado_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (perfil_id, modulo_id),
  FOREIGN KEY (perfil_id) REFERENCES perfiles(id) ON DELETE CASCADE,
  FOREIGN KEY (modulo_id) REFERENCES modulos(id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS bitacora (
  id         BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
  perfil_id  CHAR(36),
  accion     VARCHAR(500) NOT NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (perfil_id) REFERENCES perfiles(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cada vez que el colaborador comprueba una opción en una evaluación de módulo (opción múltiple).
-- Se reintenta hasta acertar; «intento» cuenta 1, 2, 3… por persona y pregunta.
CREATE TABLE IF NOT EXISTS intentos_reactivo (
  id              CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  perfil_id       CHAR(36)    NOT NULL,
  reactivo_id     CHAR(36)    NOT NULL,
  cuestionario_id CHAR(36)    NOT NULL,
  modulo_id       CHAR(36),
  empresa_id      CHAR(36),                       -- copia al responder (para reportes por empresa y área)
  area_id         CHAR(36),
  intento         INT         NOT NULL,
  opcion          INT         NOT NULL,
  correcta        TINYINT(1)  NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY (perfil_id, reactivo_id, intento),
  KEY (perfil_id, cuestionario_id),
  KEY (empresa_id, area_id, cuestionario_id),
  FOREIGN KEY (perfil_id)       REFERENCES perfiles(id)      ON DELETE CASCADE,
  FOREIGN KEY (reactivo_id)     REFERENCES reactivos(id)     ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id) ON DELETE CASCADE,
  FOREIGN KEY (modulo_id)       REFERENCES modulos(id)       ON DELETE SET NULL,
  FOREIGN KEY (empresa_id)      REFERENCES empresas(id)      ON DELETE SET NULL,
  FOREIGN KEY (area_id)         REFERENCES areas(id)         ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Respuestas abiertas (y de escala) de las evaluaciones de módulo. Las abiertas las califica un administrador.
CREATE TABLE IF NOT EXISTS respuestas_abiertas (
  id              CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  perfil_id       CHAR(36)    NOT NULL,
  reactivo_id     CHAR(36)    NOT NULL,
  cuestionario_id CHAR(36)    NOT NULL,
  modulo_id       CHAR(36),
  empresa_id      CHAR(36),
  area_id         CHAR(36),
  texto           TEXT        NOT NULL,
  calificacion    ENUM('aprobada','no_aprobada'),  -- NULL = pendiente de calificar
  comentario      TEXT,
  calificado_por  CHAR(36),
  calificado_at   DATETIME(3),
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY (perfil_id, reactivo_id),
  KEY (empresa_id, calificacion),
  FOREIGN KEY (perfil_id)       REFERENCES perfiles(id)      ON DELETE CASCADE,
  FOREIGN KEY (reactivo_id)     REFERENCES reactivos(id)     ON DELETE CASCADE,
  FOREIGN KEY (cuestionario_id) REFERENCES cuestionarios(id) ON DELETE CASCADE,
  FOREIGN KEY (modulo_id)       REFERENCES modulos(id)       ON DELETE SET NULL,
  FOREIGN KEY (empresa_id)      REFERENCES empresas(id)      ON DELETE SET NULL,
  FOREIGN KEY (area_id)         REFERENCES areas(id)         ON DELETE SET NULL,
  FOREIGN KEY (calificado_por)  REFERENCES perfiles(id)      ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Migración: mensajes de retroalimentación en reactivos (bases creadas antes) ----------
SET @falta = (SELECT COUNT(*) = 0 FROM information_schema.columns
               WHERE table_schema = DATABASE() AND table_name = 'reactivos' AND column_name = 'msg_acierto');
SET @sql = IF(@falta, 'ALTER TABLE reactivos ADD COLUMN msg_acierto TEXT, ADD COLUMN msg_error TEXT, ADD COLUMN msg_opciones JSON', 'DO 0');
PREPARE paso FROM @sql; EXECUTE paso; DEALLOCATE PREPARE paso;

-- ---------- Migración: versión del aviso de privacidad aceptada (bases creadas antes) ----------
SET @falta = (SELECT COUNT(*) = 0 FROM information_schema.columns
               WHERE table_schema = DATABASE() AND table_name = 'perfiles' AND column_name = 'aviso_version');
SET @sql = IF(@falta, 'ALTER TABLE perfiles ADD COLUMN aviso_version VARCHAR(20) AFTER aviso_aceptado_at', 'DO 0');
PREPARE paso FROM @sql; EXECUTE paso; DEALLOCATE PREPARE paso;

-- ---------- Migración: curso único por empresa → cursos por área ----------
-- Las empresas que tenían empresas.programa_id pasan a tener ese curso en todas sus áreas, con todos los módulos
-- y liberado igual que antes. Después se vacían las columnas viejas, así que volver a ejecutarlo no hace nada.
INSERT IGNORE INTO empresa_programas (empresa_id, programa_id)
  SELECT id, programa_id FROM empresas WHERE programa_id IS NOT NULL;
INSERT IGNORE INTO empresa_programa_areas (empresa_id, programa_id, area_id, liberado)
  SELECT e.id, e.programa_id, a.id, e.programa_liberado FROM empresas e JOIN areas a ON a.empresa_id = e.id WHERE e.programa_id IS NOT NULL;
INSERT IGNORE INTO empresa_programa_modulos (empresa_id, programa_id, area_id, modulo_id)
  SELECT e.id, e.programa_id, a.id, m.id FROM empresas e JOIN areas a ON a.empresa_id = e.id JOIN modulos m ON m.programa_id = e.programa_id
   WHERE e.programa_id IS NOT NULL;
UPDATE empresas SET programa_id = NULL, programa_liberado = 0 WHERE programa_id IS NOT NULL;
