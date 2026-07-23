-- ==========================================
-- Migration 015: Vínculo Funcionário x Usuário
-- Data: 23/07/2026
-- ==========================================

USE BomboniereERP;

ALTER TABLE funcionarios
    ADD COLUMN usuario_id INT NULL AFTER nome;

ALTER TABLE funcionarios
    ADD INDEX idx_usuario_id (usuario_id);

ALTER TABLE funcionarios
    ADD CONSTRAINT fk_funcionarios_usuario
        FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE funcionarios
    ADD CONSTRAINT uk_funcionarios_usuario_id UNIQUE (usuario_id);
