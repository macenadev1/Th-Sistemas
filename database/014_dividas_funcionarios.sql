-- ==========================================
-- Migration 014: Dívidas de Funcionários por Itens
-- Data: 21/07/2026
-- ==========================================

USE BomboniereERP;

CREATE TABLE IF NOT EXISTS funcionario_dividas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    funcionario_id INT NOT NULL,
    usuario_registro_id INT NOT NULL,
    usuario_quitacao_id INT NULL,
    status ENUM('pendente', 'quitada', 'cancelada') NOT NULL DEFAULT 'pendente',
    observacoes TEXT,
    data_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    data_quitacao TIMESTAMP NULL,
    data_atualizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id) ON DELETE RESTRICT,
    FOREIGN KEY (usuario_registro_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
    FOREIGN KEY (usuario_quitacao_id) REFERENCES usuarios(id) ON DELETE SET NULL,
    INDEX idx_funcionario_status (funcionario_id, status),
    INDEX idx_status_data_registro (status, data_registro),
    INDEX idx_usuario_registro (usuario_registro_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS funcionario_divida_itens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    divida_id INT NOT NULL,
    produto_id INT NULL,
    codigo_barras VARCHAR(100) NULL,
    nome_produto VARCHAR(255) NOT NULL,
    quantidade INT NOT NULL,
    preco_unitario DECIMAL(10, 2) NOT NULL,
    subtotal DECIMAL(10, 2) NOT NULL,
    data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (divida_id) REFERENCES funcionario_dividas(id) ON DELETE CASCADE,
    FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE SET NULL,
    INDEX idx_divida_id (divida_id),
    INDEX idx_codigo_barras (codigo_barras)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
