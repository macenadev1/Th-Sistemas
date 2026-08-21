-- ==========================================
-- Migration 016: Vínculo entre vendas e dívidas de funcionários
-- Data: 21/08/2026
-- ==========================================

USE BomboniereERP;

CREATE TABLE IF NOT EXISTS vendas_funcionario_dividas (
    venda_id INT NOT NULL,
    divida_id INT NOT NULL,
    data_vinculo TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (venda_id, divida_id),
    FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE CASCADE,
    FOREIGN KEY (divida_id) REFERENCES funcionario_dividas(id) ON DELETE RESTRICT,
    INDEX idx_vfd_divida_id (divida_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;