-- =============================================
-- MIGRACAO 017: Peso no item pesavel e custo total historico por item
-- Data: 08/08/2026
-- =============================================

USE BomboniereERP;

ALTER TABLE itens_venda
    ADD COLUMN custo_total_item DECIMAL(10, 2) NOT NULL DEFAULT 0
    AFTER preco_custo_unitario,
    ADD COLUMN peso_balanca_kg DECIMAL(10, 3) NULL
    AFTER valor_total_balanca;

-- Backfill para historico antigo: manter custo total baseado no modelo anterior
UPDATE itens_venda
SET custo_total_item = ROUND(preco_custo_unitario * quantidade, 2)
WHERE id > 0
  AND custo_total_item = 0;

-- Saneamento: peso so faz sentido para itens de balanca
UPDATE itens_venda
SET peso_balanca_kg = NULL
WHERE id > 0
  AND tipo_preco_item <> 'balanca_total';
