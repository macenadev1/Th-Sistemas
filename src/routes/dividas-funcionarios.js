const express = require('express');
const router = express.Router();
const { getPool } = require('../config/database');
const { requireAuth, requireAdmin } = require('./auth');

function toNumero(valor, fallback = 0) {
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : fallback;
}

function arredondarMoeda(valor) {
    return Math.round((toNumero(valor) + Number.EPSILON) * 100) / 100;
}

function criarMapaItensQuitacao(itens) {
    return itens.reduce((mapa, item) => {
        const quantidade = Number(item.quantidade);
        const preco = arredondarMoeda(Number(item.preco_unitario));
        const chave = `${String(item.codigo_barras || '').trim()}|${String(item.nome_produto || '').trim()}|${preco.toFixed(2)}`;
        const atual = mapa.get(chave) || { quantidade: 0, subtotal: 0 };
        atual.quantidade += quantidade;
        atual.subtotal = arredondarMoeda(atual.subtotal + arredondarMoeda(preco * quantidade));
        mapa.set(chave, atual);
        return mapa;
    }, new Map());
}

function normalizarItensDivida(itens = []) {
    if (!Array.isArray(itens) || itens.length === 0) {
        throw new Error('Informe ao menos um item para registrar a dívida');
    }

    return itens.map((item) => {
        const quantidade = Math.max(1, Math.trunc(toNumero(item.quantidade, 0)));
        const precoUnitario = arredondarMoeda(toNumero(item.preco_unitario, item.preco));
        const subtotalCalculado = arredondarMoeda(precoUnitario * quantidade);
        const subtotalInformado = arredondarMoeda(toNumero(item.subtotal, subtotalCalculado));

        return {
            produto_id: item.produto_id ? Number(item.produto_id) : null,
            codigo_barras: String(item.codigo_barras || item.codigo || '').trim() || null,
            nome_produto: String(item.nome_produto || item.nome || '').trim(),
            quantidade,
            preco_unitario: precoUnitario,
            subtotal: subtotalInformado > 0 ? subtotalInformado : subtotalCalculado
        };
    }).map((item) => {
        if (!item.nome_produto) {
            throw new Error('Todos os itens da dívida devem ter nome do produto');
        }

        if (!item.codigo_barras) {
            throw new Error(`Item ${item.nome_produto} sem código de barras. Não é possível registrar para dívida.`);
        }

        if (item.preco_unitario <= 0) {
            throw new Error(`Preço inválido no item ${item.nome_produto}`);
        }

        return item;
    });
}

async function obterFuncionarioVinculadoId(executor, usuario) {
    if (usuario?.role === 'admin') {
        return null;
    }

    const [funcionarios] = await executor.query(
        'SELECT id FROM funcionarios WHERE usuario_id = ? AND ativo = TRUE LIMIT 1',
        [usuario.id]
    );

    if (funcionarios.length === 0) {
        const error = new Error('Operador sem vínculo ativo com funcionário. Procure um administrador.');
        error.statusCode = 403;
        throw error;
    }

    return Number(funcionarios[0].id);
}

router.get('/', requireAuth, async (req, res) => {
    try {
        const pool = getPool();
        const { status = 'pendente', funcionario_id } = req.query;
        const funcionarioVinculadoId = await obterFuncionarioVinculadoId(pool, req.usuario);

        let where = 'WHERE 1=1';
        const params = [];

        if (status && status !== 'todos') {
            where += ' AND d.status = ?';
            params.push(status);
        }

        if (funcionarioVinculadoId) {
            where += ' AND d.funcionario_id = ?';
            params.push(funcionarioVinculadoId);
        } else if (funcionario_id) {
            where += ' AND d.funcionario_id = ?';
            params.push(funcionario_id);
        }

        const [rows] = await pool.query(
            `SELECT
                d.id,
                d.funcionario_id,
                f.nome AS funcionario_nome,
                d.status,
                d.observacoes,
                d.data_registro,
                d.data_quitacao,
                d.usuario_registro_id,
                u.nome AS usuario_registro_nome,
                d.usuario_quitacao_id,
                uq.nome AS usuario_quitacao_nome,
                COALESCE(t.total_valor, 0) AS total_valor,
                COALESCE(t.total_itens, 0) AS total_itens,
                COALESCE(t.total_linhas, 0) AS total_linhas
             FROM funcionario_dividas d
             INNER JOIN funcionarios f ON f.id = d.funcionario_id
             LEFT JOIN usuarios u ON u.id = d.usuario_registro_id
             LEFT JOIN usuarios uq ON uq.id = d.usuario_quitacao_id
             LEFT JOIN (
                SELECT
                    divida_id,
                    SUM(subtotal) AS total_valor,
                    SUM(quantidade) AS total_itens,
                    COUNT(*) AS total_linhas
                FROM funcionario_divida_itens
                GROUP BY divida_id
             ) t ON t.divida_id = d.id
             ${where}
             ORDER BY d.data_registro DESC`,
            params
        );

        res.json({ success: true, data: rows });
    } catch (error) {
        console.error('Erro ao listar dívidas de funcionários:', error);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Erro ao listar dívidas de funcionários' });
    }
});

router.get('/:id', requireAuth, async (req, res) => {
    try {
        const pool = getPool();
        const funcionarioVinculadoId = await obterFuncionarioVinculadoId(pool, req.usuario);
        const whereEscopo = funcionarioVinculadoId ? ' AND d.funcionario_id = ?' : '';
        const params = funcionarioVinculadoId ? [req.params.id, funcionarioVinculadoId] : [req.params.id];

        const [dividas] = await pool.query(
            `SELECT
                d.*,
                f.nome AS funcionario_nome,
                u.nome AS usuario_registro_nome,
                uq.nome AS usuario_quitacao_nome
             FROM funcionario_dividas d
             INNER JOIN funcionarios f ON f.id = d.funcionario_id
             LEFT JOIN usuarios u ON u.id = d.usuario_registro_id
             LEFT JOIN usuarios uq ON uq.id = d.usuario_quitacao_id
             WHERE d.id = ?${whereEscopo}`,
            params
        );

        if (dividas.length === 0) {
            return res.status(404).json({ success: false, message: 'Dívida não encontrada' });
        }

        const [itens] = await pool.query(
            `SELECT
                id,
                produto_id,
                codigo_barras,
                nome_produto,
                quantidade,
                preco_unitario,
                subtotal,
                data_criacao
             FROM funcionario_divida_itens
             WHERE divida_id = ?
             ORDER BY id ASC`,
            [req.params.id]
        );

        res.json({
            success: true,
            data: {
                ...dividas[0],
                itens
            }
        });
    } catch (error) {
        console.error('Erro ao buscar dívida de funcionário:', error);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Erro ao buscar dívida de funcionário' });
    }
});

router.post('/', requireAuth, async (req, res) => {
    const pool = getPool();
    const connection = await pool.getConnection();

    try {
        const funcionarioId = Number(req.body.funcionario_id);
        const observacoes = req.body.observacoes ? String(req.body.observacoes).trim() : null;
        const itens = normalizarItensDivida(req.body.itens || []);

        if (!Number.isFinite(funcionarioId) || funcionarioId <= 0) {
            return res.status(400).json({ success: false, message: 'Funcionário inválido' });
        }

        await connection.beginTransaction();

        const [funcionarios] = await connection.query(
            'SELECT id, nome, ativo FROM funcionarios WHERE id = ? FOR UPDATE',
            [funcionarioId]
        );

        if (funcionarios.length === 0 || !funcionarios[0].ativo) {
            throw new Error('Funcionário não encontrado ou inativo');
        }

        const [insertDivida] = await connection.query(
            `INSERT INTO funcionario_dividas (
                funcionario_id,
                usuario_registro_id,
                observacoes,
                status
            ) VALUES (?, ?, ?, 'pendente')`,
            [funcionarioId, req.usuario.id, observacoes]
        );

        const dividaId = insertDivida.insertId;

        for (const item of itens) {
            await connection.query(
                `INSERT INTO funcionario_divida_itens (
                    divida_id,
                    produto_id,
                    codigo_barras,
                    nome_produto,
                    quantidade,
                    preco_unitario,
                    subtotal
                ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    dividaId,
                    item.produto_id,
                    item.codigo_barras,
                    item.nome_produto,
                    item.quantidade,
                    item.preco_unitario,
                    item.subtotal
                ]
            );
        }

        await connection.commit();

        res.status(201).json({
            success: true,
            message: 'Dívida registrada com sucesso',
            data: { id: dividaId }
        });
    } catch (error) {
        await connection.rollback();
        console.error('Erro ao registrar dívida de funcionário:', error);
        const statusCode = String(error.message || '').includes('Funcionário') ? 400 : 500;
        res.status(statusCode).json({ success: false, message: error.message || 'Erro ao registrar dívida' });
    } finally {
        connection.release();
    }
});

router.post('/:id/lancar-carrinho', requireAuth, async (req, res) => {
    const pool = getPool();
    const connection = await pool.getConnection();

    try {
        const idsSolicitados = Array.from(new Set(
            (Array.isArray(req.body?.ids) ? req.body.ids : [req.params.id])
                .map(Number)
                .filter((id) => Number.isInteger(id) && id > 0)
        ));
        if (idsSolicitados.length === 0) {
            return res.status(400).json({ success: false, message: 'Informe ao menos uma dívida válida' });
        }

        const funcionarioVinculadoId = await obterFuncionarioVinculadoId(connection, req.usuario);
        const whereEscopo = funcionarioVinculadoId ? ' AND d.funcionario_id = ?' : '';
        const placeholders = idsSolicitados.map(() => '?').join(', ');
        const params = funcionarioVinculadoId
            ? [...idsSolicitados, funcionarioVinculadoId]
            : idsSolicitados;

        const [dividas] = await connection.query(
            `SELECT d.id, d.status, d.funcionario_id, f.nome AS funcionario_nome
             FROM funcionario_dividas d
             INNER JOIN funcionarios f ON f.id = d.funcionario_id
             WHERE d.id IN (${placeholders})${whereEscopo}
             ORDER BY d.id ASC`,
            params
        );

        if (dividas.length !== idsSolicitados.length) {
            return res.status(404).json({ success: false, message: 'Dívida não encontrada' });
        }

        if (dividas.some((divida) => divida.status !== 'pendente')) {
            return res.status(400).json({ success: false, message: 'A dívida selecionada não está pendente' });
        }

        const funcionarioId = dividas[0].funcionario_id;
        if (dividas.some((divida) => divida.funcionario_id !== funcionarioId)) {
            return res.status(400).json({ success: false, message: 'Todas as dívidas devem pertencer ao mesmo funcionário' });
        }

        const [itens] = await connection.query(
            `SELECT
                divida_id,
                produto_id,
                codigo_barras,
                nome_produto,
                quantidade,
                preco_unitario,
                subtotal
             FROM funcionario_divida_itens
             WHERE divida_id IN (${placeholders})
             ORDER BY id ASC`,
            idsSolicitados
        );

        if (itens.length === 0) {
            return res.status(400).json({ success: false, message: 'Dívida sem itens para lançar no carrinho' });
        }

        res.json({
            success: true,
            message: 'Itens lançados no carrinho. A dívida será quitada somente após finalizar a venda.',
            data: {
                ...(idsSolicitados.length === 1 ? { divida_id: idsSolicitados[0] } : {}),
                divida_ids: idsSolicitados,
                funcionario_id: funcionarioId,
                funcionario_nome: dividas[0].funcionario_nome,
                itens: itens.map((item) => ({
                    codigo: item.codigo_barras,
                    nome: item.nome_produto,
                    quantidade: Number(item.quantidade),
                    preco: toNumero(item.preco_unitario),
                    subtotal_exato: toNumero(item.subtotal)
                }))
            }
        });
    } catch (error) {
        console.error('Erro ao lançar dívida no carrinho:', error);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Erro ao lançar dívida no carrinho' });
    } finally {
        connection.release();
    }
});

router.post('/:id/confirmar-pagamento', requireAuth, async (req, res) => {
    return res.status(410).json({
        success: false,
        message: 'Rota descontinuada. Lance a dívida no carrinho e finalize pela rota de vendas.'
    });

    const pool = getPool();
    const connection = await pool.getConnection();

    try {
        const vendaId = Number(req.body?.venda_id || 0);
        if (!Number.isInteger(vendaId) || vendaId <= 0) {
            return res.status(400).json({ success: false, message: 'Venda válida é obrigatória para quitar a dívida' });
        }
        const funcionarioVinculadoId = await obterFuncionarioVinculadoId(connection, req.usuario);
        const whereEscopo = funcionarioVinculadoId ? ' AND funcionario_id = ?' : '';
        const params = funcionarioVinculadoId ? [req.params.id, funcionarioVinculadoId] : [req.params.id];

        await connection.beginTransaction();

        const [dividas] = await connection.query(
            `SELECT id, status
             FROM funcionario_dividas
             WHERE id = ?${whereEscopo}
             FOR UPDATE`,
            params
        );

        if (dividas.length === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Dívida não encontrada' });
        }

        const divida = dividas[0];

        const [vendas] = await connection.query(
            'SELECT id, cancelado FROM vendas WHERE id = ? FOR UPDATE',
            [vendaId]
        );

        if (vendas.length === 0 || vendas[0].cancelado) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'Venda informada inválida para quitação da dívida' });
        }

        const [itensDivida] = await connection.query(
            `SELECT codigo_barras, nome_produto, quantidade, preco_unitario, subtotal
             FROM funcionario_divida_itens
             WHERE divida_id = ?
             ORDER BY id ASC`,
            [req.params.id]
        );
        const [itensVenda] = await connection.query(
            `SELECT codigo_barras, nome_produto, quantidade, preco_unitario, subtotal
             FROM itens_venda
             WHERE venda_id = ?
             ORDER BY id ASC`,
            [vendaId]
        );
        const mapaDivida = criarMapaItensQuitacao(itensDivida);
        const mapaVenda = criarMapaItensQuitacao(itensVenda);
        if (mapaDivida.size === 0 || mapaDivida.size !== mapaVenda.size) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'Venda informada não corresponde aos itens da dívida' });
        }
        for (const [chave, esperado] of mapaDivida) {
            const recebido = mapaVenda.get(chave);
            if (!recebido
                || recebido.quantidade !== esperado.quantidade
                || Math.abs(recebido.subtotal - esperado.subtotal) > 0.01) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: 'Venda informada não corresponde aos itens da dívida' });
            }
        }

        if (divida.status === 'cancelada') {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'Dívida cancelada não pode ser quitada' });
        }

        if (divida.status === 'quitada') {
            await connection.commit();
            return res.json({ success: true, message: 'Dívida já estava quitada' });
        }

        await connection.query(
            `UPDATE funcionario_dividas
             SET status = 'quitada',
                 data_quitacao = NOW(),
                 usuario_quitacao_id = ?
             WHERE id = ? AND status = 'pendente'`,
            [req.usuario.id, req.params.id]
        );

        await connection.commit();

        res.json({ success: true, message: 'Dívida marcada como paga com sucesso' });
    } catch (error) {
        await connection.rollback();
        console.error('Erro ao confirmar pagamento da dívida:', error);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Erro ao confirmar pagamento da dívida' });
    } finally {
        connection.release();
    }
});

router.put('/:id', requireAuth, requireAdmin, async (req, res) => {
    const pool = getPool();
    const connection = await pool.getConnection();

    try {
        const funcionarioId = Number(req.body.funcionario_id);
        const observacoes = req.body.observacoes ? String(req.body.observacoes).trim() : null;
        const itens = req.body.itens ? normalizarItensDivida(req.body.itens) : null;

        await connection.beginTransaction();

        const [dividas] = await connection.query(
            'SELECT id, status FROM funcionario_dividas WHERE id = ? FOR UPDATE',
            [req.params.id]
        );

        if (dividas.length === 0) {
            return res.status(404).json({ success: false, message: 'Dívida não encontrada' });
        }

        if (dividas[0].status !== 'pendente') {
            return res.status(400).json({ success: false, message: 'Somente dívidas pendentes podem ser alteradas' });
        }

        if (Number.isFinite(funcionarioId) && funcionarioId > 0) {
            const [funcionarios] = await connection.query('SELECT id, ativo FROM funcionarios WHERE id = ? FOR UPDATE', [funcionarioId]);
            if (funcionarios.length === 0 || !funcionarios[0].ativo) {
                return res.status(400).json({ success: false, message: 'Funcionário não encontrado ou inativo' });
            }
        }

        await connection.query(
            `UPDATE funcionario_dividas
             SET funcionario_id = COALESCE(?, funcionario_id),
                 observacoes = ?,
                 data_atualizacao = NOW()
             WHERE id = ?`,
            [Number.isFinite(funcionarioId) && funcionarioId > 0 ? funcionarioId : null, observacoes, req.params.id]
        );

        if (Array.isArray(itens)) {
            await connection.query('DELETE FROM funcionario_divida_itens WHERE divida_id = ?', [req.params.id]);

            for (const item of itens) {
                await connection.query(
                    `INSERT INTO funcionario_divida_itens (
                        divida_id,
                        produto_id,
                        codigo_barras,
                        nome_produto,
                        quantidade,
                        preco_unitario,
                        subtotal
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [
                        req.params.id,
                        item.produto_id,
                        item.codigo_barras,
                        item.nome_produto,
                        item.quantidade,
                        item.preco_unitario,
                        item.subtotal
                    ]
                );
            }
        }

        await connection.commit();

        res.json({ success: true, message: 'Dívida atualizada com sucesso' });
    } catch (error) {
        await connection.rollback();
        console.error('Erro ao atualizar dívida de funcionário:', error);
        res.status(500).json({ success: false, message: error.message || 'Erro ao atualizar dívida' });
    } finally {
        connection.release();
    }
});

router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const pool = getPool();

        const [result] = await pool.query(
            `UPDATE funcionario_dividas
             SET status = 'cancelada',
                 data_atualizacao = NOW()
             WHERE id = ? AND status = 'pendente'`,
            [req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(400).json({ success: false, message: 'Dívida não encontrada ou já finalizada' });
        }

        res.json({ success: true, message: 'Dívida cancelada com sucesso' });
    } catch (error) {
        console.error('Erro ao cancelar dívida de funcionário:', error);
        res.status(500).json({ success: false, message: 'Erro ao cancelar dívida' });
    }
});

module.exports = router;
