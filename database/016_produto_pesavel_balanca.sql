-- =============================================
-- MIGRACAO 016: Produto pesavel e valor de balanca no item de venda
-- Data: 08/08/2026
-- =============================================

USE BomboniereERP;

-- 1) Produtos pesaveis
ALTER TABLE produtos
    ADD COLUMN pesavel BOOLEAN NOT NULL DEFAULT FALSE
    COMMENT 'Quando TRUE, o valor da venda e informado pela balanca no PDV'
    AFTER desconto_percentual;

-- 2) Metadados de preco no item da venda
ALTER TABLE itens_venda
    ADD COLUMN tipo_preco_item ENUM('catalogo', 'balanca_total') NOT NULL DEFAULT 'catalogo'
    AFTER preco_custo_unitario,
    ADD COLUMN valor_total_balanca DECIMAL(10, 2) NULL
    AFTER tipo_preco_item;

-- 3) Saneamento: quando item veio de balanca e nao gravou valor_total_balanca, usar subtotal
UPDATE itens_venda
SET valor_total_balanca = subtotal
WHERE id > 0
    AND tipo_preco_item = 'balanca_total'
    AND valor_total_balanca IS NULL;
