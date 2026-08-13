const API_URL = window.API_URL || `${window.location.origin}/api`;
let carrinho = [];
let serverOnline = false;
let pagamentos = []; // Array para armazenar os pagamentos
let processandoVenda = false; // Flag para evitar vendas duplicadas
let monitorConexaoInterval = null;
let ultimoStatusConexao = null;
const TOLERANCIA_FECHAMENTO = 0.01;
let produtoPesavelPendente = null;

let descontoManual = {
    item: {
        indice: null,
        tipo: 'valor',
        valor: 0
    },
    total: {
        tipo: 'valor',
        valor: 0
    }
};

let funcionariosDividaLista = [];
let dividasFuncionariosLista = [];
let dividaEmQuitacao = null;

function gerarAssinaturaCarrinho() {
    return carrinho
        .map((item) => `${item.codigo}|${Number(item.quantidade)}|${Number(item.preco).toFixed(2)}|${Number(obterSubtotalItem(item)).toFixed(2)}`)
        .join('||');
}

function limparContextoDividaEmQuitacao() {
    dividaEmQuitacao = null;
}

// Carregar histórico de fechamentos da API
async function carregarHistoricoFechamentos() {
    try {
        const response = await fetch(`${API_URL}/caixa/fechamentos`);
        const data = await response.json();
        return data.success ? data.fechamentos : [];
    } catch (error) {
        console.error('Erro ao carregar histórico:', error);
        return [];
    }
}

// Verificar conexão com servidor
async function verificarConexao() {
    try {
        const response = await fetch(`${API_URL}/health`, { cache: 'no-store' });
        serverOnline = response.ok;
        
        const badge = document.getElementById('statusBadge');
        if (serverOnline) {
            badge.className = 'status-badge online';
            badge.textContent = '● Online';
        } else {
            badge.className = 'status-badge offline';
            badge.textContent = '● Offline';
        }
    } catch (error) {
        serverOnline = false;
        const badge = document.getElementById('statusBadge');
        badge.className = 'status-badge offline';
        badge.textContent = '● Servidor Offline';
    }

    if (ultimoStatusConexao !== null && ultimoStatusConexao !== serverOnline) {
        const tipo = serverOnline ? 'success' : 'error';
        const mensagem = serverOnline ? 'Conexao com servidor restabelecida.' : 'Servidor offline! Verifique a conexao.';
        mostrarNotificacao(mensagem, tipo);
    }

    ultimoStatusConexao = serverOnline;
    return serverOnline;
}

function iniciarMonitoramentoConexao() {
    if (monitorConexaoInterval) {
        clearInterval(monitorConexaoInterval);
    }

    monitorConexaoInterval = setInterval(() => {
        verificarConexao();
    }, 10000);

    window.addEventListener('online', () => verificarConexao());
    window.addEventListener('offline', () => verificarConexao());

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            verificarConexao();
        }
    });
}

function obterSubtotalItem(item) {
    const subtotalExato = Number(item.subtotal_exato);
    if (Number.isFinite(subtotalExato)) {
        return subtotalExato;
    }

    return Number(item.preco) * Number(item.quantidade);
}

function calcularTotalCarrinho() {
    return carrinho.reduce((sum, item) => sum + obterSubtotalItem(item), 0);
}

function arredondarMoeda(valor) {
    return Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
}

function clamp(valor, minimo, maximo) {
    return Math.min(Math.max(valor, minimo), maximo);
}

function extrairListaVendasResposta(payload) {
    if (Array.isArray(payload)) {
        return payload;
    }

    if (payload && payload.success === false) {
        throw new Error(payload.message || 'Erro ao carregar vendas');
    }

    if (payload && Array.isArray(payload.data)) {
        return payload.data;
    }

    if (payload && Array.isArray(payload.vendas)) {
        return payload.vendas;
    }

    return [];
}

function obterResumoVendaAtual() {
    const subtotalBruto = arredondarMoeda(calcularTotalCarrinho());

    let descontoItemAplicado = 0;
    let subtotalItemAlvo = 0;
    const indiceItem = descontoManual.item.indice;

    if (indiceItem !== null && indiceItem >= 0 && indiceItem < carrinho.length) {
        subtotalItemAlvo = arredondarMoeda(obterSubtotalItem(carrinho[indiceItem]));

        if (descontoManual.item.tipo === 'percentual') {
            const percentual = clamp(Number(descontoManual.item.valor) || 0, 0, 100);
            descontoItemAplicado = arredondarMoeda(subtotalItemAlvo * (percentual / 100));
        } else {
            const valor = Math.max(0, Number(descontoManual.item.valor) || 0);
            descontoItemAplicado = arredondarMoeda(Math.min(valor, subtotalItemAlvo));
        }

        descontoItemAplicado = Math.min(descontoItemAplicado, subtotalItemAlvo);
    }

    const subtotalAposDescontoItem = arredondarMoeda(Math.max(0, subtotalBruto - descontoItemAplicado));

    let descontoTotalAplicado = 0;
    if (descontoManual.total.tipo === 'percentual') {
        const percentualTotal = clamp(Number(descontoManual.total.valor) || 0, 0, 100);
        descontoTotalAplicado = arredondarMoeda(subtotalAposDescontoItem * (percentualTotal / 100));
    } else {
        const valorTotal = Math.max(0, Number(descontoManual.total.valor) || 0);
        descontoTotalAplicado = arredondarMoeda(Math.min(valorTotal, subtotalAposDescontoItem));
    }

    descontoTotalAplicado = Math.min(descontoTotalAplicado, subtotalAposDescontoItem);
    const descontoGeral = arredondarMoeda(descontoItemAplicado + descontoTotalAplicado);
    const totalFinal = arredondarMoeda(Math.max(0, subtotalBruto - descontoGeral));

    return {
        subtotalBruto,
        subtotalItemAlvo,
        descontoItemAplicado,
        descontoTotalAplicado,
        descontoGeral,
        totalFinal
    };
}

function resetarDescontosManuais() {
    descontoManual = {
        item: {
            indice: null,
            tipo: 'valor',
            valor: 0
        },
        total: {
            tipo: 'valor',
            valor: 0
        }
    };

    const selectItem = document.getElementById('descontoItemAlvo');
    if (selectItem) {
        selectItem.value = '';
    }

    const tipoItem = document.getElementById('descontoItemTipo');
    if (tipoItem) {
        tipoItem.value = 'valor';
    }

    const valorItem = document.getElementById('descontoItemValor');
    if (valorItem) {
        valorItem.value = '';
    }

    const tipoTotal = document.getElementById('descontoTotalTipo');
    if (tipoTotal) {
        tipoTotal.value = 'valor';
    }

    const valorTotal = document.getElementById('descontoTotalValor');
    if (valorTotal) {
        valorTotal.value = '';
    }
}

function atualizarResumoDescontoManual() {
    const resumo = obterResumoVendaAtual();
    const subtotalVenda = document.getElementById('subtotalVenda');
    const descontoItens = document.getElementById('descontoItensAplicado');
    const descontoTotal = document.getElementById('descontoTotalAplicado');
    const totalFinal = document.getElementById('totalFinal');

    if (subtotalVenda) {
        subtotalVenda.textContent = `R$ ${resumo.subtotalBruto.toFixed(2)}`;
    }

    if (descontoItens) {
        descontoItens.textContent = `- R$ ${resumo.descontoItemAplicado.toFixed(2)}`;
    }

    if (descontoTotal) {
        descontoTotal.textContent = `- R$ ${resumo.descontoTotalAplicado.toFixed(2)}`;
    }

    if (totalFinal) {
        totalFinal.textContent = `R$ ${resumo.totalFinal.toFixed(2)}`;
    }
}

function popularItensDescontoManual() {
    const select = document.getElementById('descontoItemAlvo');
    if (!select) {
        return;
    }

    const opcoes = ['<option value="">Selecione um item</option>'];
    carrinho.forEach((item, index) => {
        const subtotal = arredondarMoeda(obterSubtotalItem(item));
        opcoes.push(`<option value="${index}">${item.nome} (${item.quantidade}x) - R$ ${subtotal.toFixed(2)}</option>`);
    });

    select.innerHTML = opcoes.join('');

    if (descontoManual.item.indice !== null && descontoManual.item.indice < carrinho.length) {
        select.value = String(descontoManual.item.indice);
    } else {
        descontoManual.item.indice = null;
        select.value = '';
    }
}

function aplicarDescontoManualItem() {
    const selectItem = document.getElementById('descontoItemAlvo');
    const tipoItem = document.getElementById('descontoItemTipo');
    const valorItem = document.getElementById('descontoItemValor');

    if (!selectItem || !tipoItem || !valorItem) {
        return;
    }

    if (selectItem.value === '') {
        mostrarNotificacao('Selecione um item para aplicar desconto.', 'error');
        return;
    }

    const indiceSelecionado = Number(selectItem.value);
    const valorInformado = Math.max(0, Number(valorItem.value) || 0);
    const tipoSelecionado = tipoItem.value;

    descontoManual.item.indice = indiceSelecionado;
    descontoManual.item.tipo = tipoSelecionado;
    descontoManual.item.valor = tipoSelecionado === 'percentual'
        ? clamp(valorInformado, 0, 100)
        : valorInformado;

    valorItem.value = descontoManual.item.valor;
    atualizarPagamentos();
    mostrarNotificacao('Desconto no item aplicado.', 'success');
}

function limparDescontoManualItem() {
    descontoManual.item.indice = null;
    descontoManual.item.tipo = 'valor';
    descontoManual.item.valor = 0;

    const selectItem = document.getElementById('descontoItemAlvo');
    if (selectItem) {
        selectItem.value = '';
    }

    const tipoItem = document.getElementById('descontoItemTipo');
    if (tipoItem) {
        tipoItem.value = 'valor';
    }

    const valorItem = document.getElementById('descontoItemValor');
    if (valorItem) {
        valorItem.value = '';
    }

    atualizarPagamentos();
}

function aplicarDescontoManualTotal() {
    const tipoTotal = document.getElementById('descontoTotalTipo');
    const valorTotal = document.getElementById('descontoTotalValor');

    if (!tipoTotal || !valorTotal) {
        return;
    }

    const valorInformado = Math.max(0, Number(valorTotal.value) || 0);
    descontoManual.total.tipo = tipoTotal.value;
    descontoManual.total.valor = tipoTotal.value === 'percentual'
        ? clamp(valorInformado, 0, 100)
        : valorInformado;

    valorTotal.value = descontoManual.total.valor;
    atualizarPagamentos();
    mostrarNotificacao('Desconto no total aplicado.', 'success');
}

function limparDescontoManualTotal() {
    descontoManual.total.tipo = 'valor';
    descontoManual.total.valor = 0;

    const tipoTotal = document.getElementById('descontoTotalTipo');
    if (tipoTotal) {
        tipoTotal.value = 'valor';
    }

    const valorTotal = document.getElementById('descontoTotalValor');
    if (valorTotal) {
        valorTotal.value = '';
    }

    atualizarPagamentos();
}

function montarItensVendaComDescontoManual() {
    const resumo = obterResumoVendaAtual();

    return carrinho.map((item, index) => {
        const subtotalBrutoItem = arredondarMoeda(obterSubtotalItem(item));
        const itemSelecionado = descontoManual.item.indice === index;
        const descontoItemAplicado = itemSelecionado ? resumo.descontoItemAplicado : 0;
        const subtotalLiquidoItem = arredondarMoeda(Math.max(0, subtotalBrutoItem - descontoItemAplicado));
        const precoUnitarioLiquido = item.quantidade > 0
            ? arredondarMoeda(subtotalLiquidoItem / Number(item.quantidade))
            : 0;

        return {
            ...item,
            preco: precoUnitarioLiquido,
            subtotal: subtotalLiquidoItem,
            subtotal_bruto: subtotalBrutoItem,
            desconto_manual_tipo: itemSelecionado ? descontoManual.item.tipo : null,
            desconto_manual_valor: itemSelecionado ? Number(descontoManual.item.valor) || 0 : 0,
            desconto_manual_aplicado: descontoItemAplicado
        };
    });
}

function abrirModalValorBalanca(produto) {
    produtoPesavelPendente = produto;

    const infoProduto = document.getElementById('valorBalancaProdutoInfo');
    if (infoProduto) {
        infoProduto.textContent = `${produto.nome} (${produto.codigo_barras})`;
    }

    abrirModal('valorBalancaModal', () => {
        const inputValorBalanca = document.getElementById('valorBalancaInput');
        const inputPesoBalanca = document.getElementById('pesoBalancaInput');
        if (!inputValorBalanca) {
            return;
        }

        if (!inputValorBalanca.dataset.moedaInicializada) {
            aplicarFormatacaoMoeda(inputValorBalanca, () => {
                confirmarValorBalanca();
            });
            inputValorBalanca.dataset.moedaInicializada = 'true';
        }

        if (inputValorBalanca.resetarValor) {
            inputValorBalanca.resetarValor();
        } else {
            inputValorBalanca.value = '';
        }

        if (inputPesoBalanca) {
            inputPesoBalanca.value = '';
            inputPesoBalanca.onkeydown = function (evento) {
                if (evento.key === 'Enter') {
                    evento.preventDefault();
                    confirmarValorBalanca();
                }
            };
        }

        setTimeout(() => {
            inputValorBalanca.focus();
        }, 50);
    });
}

function cancelarValorBalanca() {
    produtoPesavelPendente = null;
    fecharModal('valorBalancaModal');
    setTimeout(() => {
        const search = document.getElementById('searchInput');
        if (search) {
            search.focus();
        }
    }, 50);
}

document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') {
        return;
    }

    const modalBalancaAtivo = document.getElementById('valorBalancaModal')?.classList.contains('active');
    if (modalBalancaAtivo) {
        produtoPesavelPendente = null;
    }
});

function confirmarValorBalanca() {
    const inputValorBalanca = document.getElementById('valorBalancaInput');
    const inputPesoBalanca = document.getElementById('pesoBalancaInput');
    if (!inputValorBalanca || !produtoPesavelPendente) {
        return;
    }

    const valorTotal = inputValorBalanca.getValorDecimal
        ? inputValorBalanca.getValorDecimal()
        : Number(String(inputValorBalanca.value || '').replace(',', '.'));

    if (!Number.isFinite(valorTotal) || valorTotal <= 0) {
        mostrarNotificacao('Informe um valor da balanca maior que zero.', 'error');
        inputValorBalanca.focus();
        return;
    }

    const pesoInformado = String(inputPesoBalanca?.value || '').trim();
    const pesoNormalizado = Number(pesoInformado.replace(',', '.'));
    if (!Number.isFinite(pesoNormalizado) || pesoNormalizado <= 0) {
        mostrarNotificacao('Informe um peso valido em kg (ex: 0,750).', 'error');
        if (inputPesoBalanca) {
            inputPesoBalanca.focus();
        }
        return;
    }

    const valorArredondado = arredondarMoeda(valorTotal);
    const pesoArredondado = Math.round((pesoNormalizado + Number.EPSILON) * 1000) / 1000;
    const produto = produtoPesavelPendente;

    carrinho.push({
        codigo: produto.codigo_barras,
        nome: `${produto.nome} (balanca)`,
        preco: valorArredondado,
        subtotal_exato: valorArredondado,
        preco_original: valorArredondado,
        desconto_percentual: 0,
        quantidade: 1,
        promocao_ativa: false,
        pesavel: true,
        tipo_preco_item: 'balanca_total',
        valor_total_balanca: valorArredondado,
        peso_balanca_kg: pesoArredondado
    });

    produtoPesavelPendente = null;
    resetarDescontosManuais();
    atualizarCarrinho();
    fecharModal('valorBalancaModal');
    mostrarNotificacao(`✓ Item de balanca adicionado (${pesoArredondado.toFixed(3)} kg)!`, 'success');

    const quantidadeInput = document.getElementById('quantidadeInput');
    if (quantidadeInput) {
        quantidadeInput.value = 1;
    }

    setTimeout(() => {
        const search = document.getElementById('searchInput');
        if (search) {
            search.focus();
        }
    }, 50);
}

// Configuração do input de busca
const searchInput = document.getElementById('searchInput');
let bufferTimeout = null;

searchInput.addEventListener('keydown', function(e) {
    // Atalho + para aumentar quantidade
    if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        const quantidadeInput = document.getElementById('quantidadeInput');
        quantidadeInput.value = parseInt(quantidadeInput.value || 1) + 1;
        quantidadeInput.style.background = '#d4edda';
        setTimeout(() => { quantidadeInput.style.background = 'white'; }, 200);
        return;
    }
    
    // Atalho - para diminuir quantidade
    if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        const quantidadeInput = document.getElementById('quantidadeInput');
        const novoValor = Math.max(1, parseInt(quantidadeInput.value || 1) - 1);
        quantidadeInput.value = novoValor;
        quantidadeInput.style.background = '#f8d7da';
        setTimeout(() => { quantidadeInput.style.background = 'white'; }, 200);
        return;
    }
    
    if (e.key === 'Enter') {
        e.preventDefault();
        adicionarProduto(this.value.trim());
        this.value = '';
    }
});

// Suporte para leitores de código de barras
searchInput.addEventListener('input', function(e) {
    clearTimeout(bufferTimeout);
    bufferTimeout = setTimeout(() => {
        if (this.value.length >= 8) {
            adicionarProduto(this.value.trim());
            this.value = '';
        }
    }, 100);
});

async function adicionarProduto(codigo) {
    if (!codigo) {
        mostrarNotificacao('Digite um código válido!', 'error');
        return;
    }

    if (!caixaAberto) {
        mostrarNotificacao('⚠️ Caixa fechado! Abra o caixa antes de realizar vendas.', 'error');
        return;
    }

    if (!serverOnline) {
        await verificarConexao();
        if (!serverOnline) {
            mostrarNotificacao('Servidor offline! Verifique a conexao.', 'error');
            return;
        }
    }

    // Obter quantidade do input
    const quantidadeInput = document.getElementById('quantidadeInput');
    const quantidadeDesejada = parseInt(quantidadeInput.value) || 1;
    
    if (quantidadeDesejada < 1) {
        mostrarNotificacao('Quantidade deve ser maior que zero!', 'error');
        return;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/${codigo}`);
        
        if (!response.ok) {
            mostrarNotificacao(`Produto "${codigo}" não encontrado!`, 'error');
            return;
        }

        const produto = await response.json();

        if (produto.pesavel === 1 || produto.pesavel === true) {
            if (!configuracoes.permiteVendaEstoqueZero && produto.estoque <= 0) {
                mostrarNotificacao(`Produto "${produto.nome}" sem estoque!`, 'error');
                return;
            }

            abrirModalValorBalanca(produto);
            return;
        }

        // Verificar estoque apenas se a configuração NÃO permite venda com estoque zero
        if (!configuracoes.permiteVendaEstoqueZero) {
            if (produto.estoque <= 0) {
                mostrarNotificacao(`Produto "${produto.nome}" sem estoque!`, 'error');
                return;
            }
        }

        // Verifica se já existe no carrinho
        const itemExistente = carrinho.find(item => item.codigo === codigo);
        
        // Calcular quantidade total que ficará no carrinho
        const quantidadeTotal = itemExistente ? (itemExistente.quantidade + quantidadeDesejada) : quantidadeDesejada;
        
        // Verifica estoque para a quantidade total
        if (!configuracoes.permiteVendaEstoqueZero) {
            if (quantidadeTotal > produto.estoque) {
                const jaNoCarrinho = itemExistente ? itemExistente.quantidade : 0;
                mostrarNotificacao(`Estoque insuficiente! Disponível: ${produto.estoque}, no carrinho: ${jaNoCarrinho}`, 'error');
                return;
            }
        }
        
        // **CALCULAR PREÇO COM BASE NA QUANTIDADE TOTAL**
        let precoFinal = parseFloat(produto.preco);
        let observacaoPromocao = '';
        
        // Se o produto tem promoção configurada
        if (produto.quantidade_promocional && produto.preco_promocional && 
            produto.quantidade_promocional > 0 && produto.preco_promocional > 0) {
            
            const qtdPromo = parseInt(produto.quantidade_promocional);
            const precoPromo = parseFloat(produto.preco_promocional);
            const precoNormal = parseFloat(produto.preco);
            
            // Se a quantidade TOTAL no carrinho atinge a promoção
            if (quantidadeTotal >= qtdPromo) {
                // Calcular quantos "pacotes" promocionais cabem
                const pacotesPromocionais = Math.floor(quantidadeTotal / qtdPromo);
                const quantidadeRestante = quantidadeTotal % qtdPromo;
                
                // Calcular preço total: pacotes promocionais + unidades restantes
                const totalPacotes = pacotesPromocionais * precoPromo;
                const totalRestante = quantidadeRestante * precoNormal;
                const valorTotal = totalPacotes + totalRestante;
                
                // Preço unitário médio
                precoFinal = valorTotal / quantidadeTotal;
                observacaoPromocao = ` (Promoção: ${qtdPromo}x por R$ ${precoPromo.toFixed(2)})`;
            }
        }
        
        if (itemExistente) {
            // Atualizar quantidade e recalcular preço
            itemExistente.quantidade = quantidadeTotal;
            itemExistente.preco = precoFinal;
            itemExistente.subtotal_exato = precoFinal * quantidadeTotal; // Armazenar subtotal exato
            itemExistente.nome = produto.nome + observacaoPromocao;
            itemExistente.promocao_ativa = !!observacaoPromocao;
            if (observacaoPromocao) {
                itemExistente.preco_original = parseFloat(produto.preco);
            }
        } else {
            // Verifica estoque apenas se a configuração NÃO permite venda com estoque zero
            if (!configuracoes.permiteVendaEstoqueZero) {
                if (quantidadeDesejada > produto.estoque) {
                    mostrarNotificacao(`Estoque insuficiente! Disponível: ${produto.estoque}`, 'error');
                    return;
                }
            }
            
            // Calcular preço com desconto já aplicado
            const descontoPercentual = parseFloat(produto.desconto_percentual) || 0;
            const precoOriginal = parseFloat(produto.preco);
            const precoComDesconto = precoOriginal * (1 - descontoPercentual / 100);
            
            // **USAR PREÇO FINAL (que pode ser promocional)**
            const precoParaUsar = observacaoPromocao ? precoFinal : precoComDesconto;
            const precoOriginalParaMostrar = observacaoPromocao ? precoOriginal : (descontoPercentual > 0 ? precoOriginal : null);
            
            carrinho.push({
                codigo: codigo,
                nome: produto.nome + observacaoPromocao,
                preco: precoParaUsar,
                subtotal_exato: precoParaUsar * quantidadeDesejada, // Armazenar subtotal exato
                preco_original: precoOriginalParaMostrar,
                desconto_percentual: observacaoPromocao ? 0 : descontoPercentual,
                quantidade: quantidadeDesejada,
                promocao_ativa: !!observacaoPromocao
            });
        }

        resetarDescontosManuais();
        atualizarCarrinho();
        
        if (quantidadeDesejada > 1) {
            mostrarNotificacao(`✓ ${quantidadeDesejada}x ${produto.nome} adicionado!`, 'success');
        } else {
            mostrarNotificacao(`✓ ${produto.nome} adicionado!`, 'success');
        }
        
        // Resetar quantidade para 1
        quantidadeInput.value = 1;
    } catch (error) {
        console.error('Erro ao adicionar produto:', error);
        mostrarNotificacao('Erro ao adicionar produto!', 'error');
    }
}

function atualizarCarrinho() {
    const cartItemsDiv = document.getElementById('cartItems');
    const totalItemsSpan = document.getElementById('totalItems');
    const subtotalSpan = document.getElementById('subtotal');
    const totalSpan = document.getElementById('total');

    if (carrinho.length === 0) {
        cartItemsDiv.innerHTML = `
            <div class="empty-cart">
                <div class="empty-cart-icon">🛒</div>
                <p class="empty-cart-main">Nenhum item adicionado ainda</p>
                <p class="empty-cart-sub">Use o leitor de código de barras ou digite o código</p>
            </div>
        `;
    } else {
        cartItemsDiv.innerHTML = carrinho.map((item, index) => {
            const temDesconto = item.desconto_percentual && item.desconto_percentual > 0;
            const precoOriginal = item.preco_original || item.preco;
            const ehPesavel = item.pesavel === true;
            
            return `
            <div class="cart-item">
                <div class="item-info">
                    <div class="item-name">${item.nome}</div>
                    <div class="item-details">
                        ${temDesconto ? 
                            `<div class="item-details-muted">Preco unitario</div>
                             <span style="text-decoration: line-through; color: #9ca3af; margin-right: 8px;">R$ ${precoOriginal.toFixed(2)}</span>
                             <span class="item-details-price" style="color: #16a34a; font-weight: 700;">R$ ${item.preco.toFixed(2)}</span>
                             <span style="background: #28a745; color: white; padding: 2px 6px; border-radius: 4px; font-size: 11px; margin-left: 5px;">-${item.desconto_percentual}%</span>`
                            :
                            ehPesavel
                                ? `<div class="item-details-muted">Valor informado pela balanca</div>
                                   <span class="item-details-price">R$ ${item.preco.toFixed(2)}</span>
                                              <span style="margin-left: 6px; color: #6b7280; font-weight: 600;">${Number(item.peso_balanca_kg || 0).toFixed(3)} kg</span>
                                   <span style="background: #f59e0b; color: #111827; padding: 2px 6px; border-radius: 4px; font-size: 11px; margin-left: 5px;">PESAVEL</span>`
                                : `<div class="item-details-muted">Preco unitario</div>
                                   <span class="item-details-price">R$ ${item.preco.toFixed(2)} cada</span>`
                        }
                    </div>
                </div>
                <div class="item-actions">
                    ${ehPesavel
                        ? `<div class="qty-controls" style="font-size: 12px; color: #6b7280; padding: 6px 8px;">QTD fixa: 1</div>`
                        : `<div class="qty-controls">
                            <button onclick="diminuirQuantidadeItem(${index})" style="
                                background: #6c757d;
                                color: white;
                                border: none;
                                padding: 5px 10px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 16px;
                                font-weight: bold;
                            " title="Diminuir quantidade">−</button>
                            <input type="number" 
                                value="${item.quantidade}" 
                                min="1" 
                                onchange="alterarQuantidadeItem(${index}, this.value)"
                                style="
                                    width: 50px;
                                    text-align: center;
                                    border: 2px solid #ddd;
                                    border-radius: 4px;
                                    padding: 5px;
                                    font-size: 14px;
                                    font-weight: bold;
                                ">
                            <button onclick="aumentarQuantidadeItem(${index})" style="
                                background: #28a745;
                                color: white;
                                border: none;
                                padding: 5px 10px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 16px;
                                font-weight: bold;
                            " title="Aumentar quantidade">+</button>
                        </div>`}
                    <div class="item-price">R$ ${obterSubtotalItem(item).toFixed(2)}</div>
                    <button onclick="removerItemCarrinho(${index})" style="
                        background: #dc3545;
                        color: white;
                        border: none;
                        padding: 8px 12px;
                        border-radius: 6px;
                        cursor: pointer;
                        font-size: 16px;
                        font-weight: bold;
                        transition: all 0.2s;
                    " onmouseover="this.style.background='#c82333'" onmouseout="this.style.background='#dc3545'" title="Remover item">
                        ✕
                    </button>
                </div>
            </div>
        `;
        }).join('');
    }

    const totalQuantidade = carrinho.reduce((sum, item) => sum + item.quantidade, 0);
    const totalValor = calcularTotalCarrinho();

    totalItemsSpan.textContent = totalQuantidade;
    subtotalSpan.textContent = `R$ ${totalValor.toFixed(2)}`;
    totalSpan.textContent = `R$ ${totalValor.toFixed(2)}`;

    document.querySelector('.items-list h3').textContent = `📋 Itens da Venda (${carrinho.length})`;
}

function removerItemCarrinho(index) {
    if (index < 0 || index >= carrinho.length) {
        mostrarNotificacao('Item inválido!', 'error');
        return;
    }
    
    const item = carrinho[index];
    carrinho.splice(index, 1);
    resetarDescontosManuais();
    atualizarCarrinho();
    mostrarNotificacao(`✓ ${item.nome} removido do carrinho!`, 'info');
}

function removerUltimoItemComConfirmacao() {
    if (carrinho.length === 0) {
        return;
    }

    const item = carrinho[carrinho.length - 1];
    const confirmou = confirm(`Remover o ultimo item (${item.nome}) do carrinho?`);
    if (!confirmou) {
        return;
    }

    removerItemCarrinho(carrinho.length - 1);
}

// Função auxiliar para recalcular promoção ao alterar quantidade
async function recalcularPromocaoItem(item) {
    if (item.pesavel) {
        return;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/${item.codigo}`);
        if (!response.ok) return;
        
        const produto = await response.json();
        
        // Verificar se tem promoção
        if (produto.quantidade_promocional && produto.preco_promocional && 
            produto.quantidade_promocional > 0 && produto.preco_promocional > 0) {
            
            const qtdPromo = parseInt(produto.quantidade_promocional);
            const precoPromo = parseFloat(produto.preco_promocional);
            const precoNormal = parseFloat(produto.preco);
            const quantidadeTotal = item.quantidade;
            
            // Se a quantidade atinge a promoção
            if (quantidadeTotal >= qtdPromo) {
                // Calcular quantos "pacotes" promocionais cabem
                const pacotesPromocionais = Math.floor(quantidadeTotal / qtdPromo);
                const quantidadeRestante = quantidadeTotal % qtdPromo;
                
                // Calcular preço total: pacotes promocionais + unidades restantes
                const totalPacotes = pacotesPromocionais * precoPromo;
                const totalRestante = quantidadeRestante * precoNormal;
                const valorTotal = totalPacotes + totalRestante;
                
                // Atualizar item com promoção
                item.subtotal_exato = valorTotal;
                item.preco = valorTotal / quantidadeTotal; // Preço médio para exibição
                item.nome = produto.nome + ` (Promoção: ${qtdPromo}x por R$ ${precoPromo.toFixed(2)})`;
                item.promocao_ativa = true;
                item.preco_original = precoNormal;
            } else {
                // Sem promoção, usar preço normal
                const descontoPercentual = parseFloat(produto.desconto_percentual) || 0;
                const precoComDesconto = precoNormal * (1 - descontoPercentual / 100);
                item.subtotal_exato = precoComDesconto * quantidadeTotal;
                item.preco = precoComDesconto;
                item.nome = produto.nome;
                item.promocao_ativa = false;
                if (descontoPercentual > 0) {
                    item.preco_original = precoNormal;
                    item.desconto_percentual = descontoPercentual;
                }
            }
        } else {
            // Produto sem promoção, recalcular subtotal normal
            item.subtotal_exato = item.preco * item.quantidade;
        }
    } catch (error) {
        console.error('Erro ao recalcular promoção:', error);
    }
}

async function aumentarQuantidadeItem(index) {
    if (index < 0 || index >= carrinho.length) return;
    
    const item = carrinho[index];

    if (item.pesavel) {
        mostrarNotificacao('Item pesavel possui quantidade fixa. Remova e adicione novamente com novo valor.', 'error');
        return;
    }
    
    // Verifica estoque apenas se a configuração NÃO permite venda com estoque zero
    if (!configuracoes.permiteVendaEstoqueZero) {
        try {
            const response = await fetch(`${API_URL}/produtos/${item.codigo}`);
            if (!response.ok) {
                mostrarNotificacao('Erro ao verificar estoque!', 'error');
                return;
            }
            
            const produto = await response.json();
            
            if (item.quantidade >= produto.estoque) {
                mostrarNotificacao(`Estoque máximo atingido! Disponível: ${produto.estoque}`, 'error');
                return;
            }
        } catch (error) {
            console.error('Erro ao aumentar quantidade:', error);
            mostrarNotificacao('Erro ao verificar estoque!', 'error');
            return;
        }
    }
    
    item.quantidade++;
    await recalcularPromocaoItem(item);
    resetarDescontosManuais();
    atualizarCarrinho();
    mostrarNotificacao(`✓ Quantidade aumentada para ${item.quantidade}`, 'success');
}

async function diminuirQuantidadeItem(index) {
    if (index < 0 || index >= carrinho.length) return;
    
    const item = carrinho[index];

    if (item.pesavel) {
        mostrarNotificacao('Item pesavel possui quantidade fixa. Use o botao de remover.', 'error');
        return;
    }
    
    if (item.quantidade <= 1) {
        mostrarNotificacao('Quantidade mínima é 1. Use o botão ✕ para remover o item.', 'error');
        return;
    }
    
    item.quantidade--;
    await recalcularPromocaoItem(item);
    resetarDescontosManuais();
    atualizarCarrinho();
    mostrarNotificacao(`✓ Quantidade diminuída para ${item.quantidade}`, 'info');
}

async function alterarQuantidadeItem(index, novaQuantidade) {
    if (index < 0 || index >= carrinho.length) return;
    
    const qtd = parseInt(novaQuantidade);
    
    if (isNaN(qtd) || qtd < 1) {
        mostrarNotificacao('Quantidade inválida!', 'error');
        atualizarCarrinho(); // Restaura valor anterior
        return;
    }
    
    const item = carrinho[index];

    if (item.pesavel) {
        mostrarNotificacao('Item pesavel possui quantidade fixa. Remova e adicione novamente com novo valor.', 'error');
        atualizarCarrinho();
        return;
    }
    
    // Verifica estoque apenas se a configuração NÃO permite venda com estoque zero
    if (!configuracoes.permiteVendaEstoqueZero) {
        try {
            const response = await fetch(`${API_URL}/produtos/${item.codigo}`);
            if (!response.ok) {
                mostrarNotificacao('Erro ao verificar estoque!', 'error');
                atualizarCarrinho();
                return;
            }
            
            const produto = await response.json();
            
            if (qtd > produto.estoque) {
                mostrarNotificacao(`Estoque insuficiente! Disponível: ${produto.estoque}`, 'error');
                atualizarCarrinho();
                return;
            }
        } catch (error) {
            console.error('Erro ao alterar quantidade:', error);
            mostrarNotificacao('Erro ao verificar estoque!', 'error');
            atualizarCarrinho();
            return;
        }
    }
    
    item.quantidade = qtd;
    await recalcularPromocaoItem(item);
    resetarDescontosManuais();
    atualizarCarrinho();
    mostrarNotificacao(`✓ Quantidade alterada para ${qtd}`, 'success');
}

function finalizarVenda() {
    if (!caixaAberto) {
        mostrarNotificacao('⚠️ Caixa fechado! Abra o caixa antes de realizar vendas.', 'error');
        return;
    }

    if (carrinho.length === 0) {
        mostrarNotificacao('Carrinho vazio! Adicione produtos primeiro.', 'error');
        return;
    }
    
    const resumo = obterResumoVendaAtual();
    popularItensDescontoManual();
    atualizarResumoDescontoManual();
    
    // Se já tem pagamentos, mostra o que já foi pago
    const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    if (pagamentos.length > 0) {
        const faltante = resumo.totalFinal - totalPago;
        mostrarNotificacao(`Pagamentos anteriores mantidos! Falta: R$ ${faltante.toFixed(2)}`, 'info');
    }
    
    const valorInput = document.getElementById('valorPagamento');
    if (valorInput.resetarValor) {
        valorInput.resetarValor();
    } else {
        valorInput.value = '';
    }
    
    abrirModal('finalizacaoModal', () => {
        // Focar no input de valor
        setTimeout(() => {
            document.getElementById('valorPagamento').focus();
        }, 100);
    });
    
    // Atualizar interface com os pagamentos existentes
    atualizarPagamentos();
}

function selecionarFormaPagamento(forma) {
    // Esta função não é mais usada no novo fluxo
}

let valorPagamentoSelecionado = 0;

function abrirModalFormaPagamento(valor) {
    valorPagamentoSelecionado = valor;
    document.getElementById('valorSelecionadoTexto').textContent = `Valor: R$ ${valor.toFixed(2)}`;
    
    // Desfocar o input de valor para evitar que continue capturando teclas
    const valorInput = document.getElementById('valorPagamento');
    if (valorInput) {
        valorInput.blur();
    }
    
    document.getElementById('formaPagamentoModal').classList.add('active');
}

function fecharModalFormaPagamento() {
    document.getElementById('formaPagamentoModal').classList.remove('active');
    valorPagamentoSelecionado = 0;
    // Focar de volta no input de valor
    setTimeout(() => {
        document.getElementById('valorPagamento').focus();
    }, 100);
}

function selecionarFormaPagamentoComValor(forma) {
    const valor = valorPagamentoSelecionado;
    
    if (!valor || valor <= 0) {
        mostrarNotificacao('Valor inválido!', 'error');
        return;
    }
    
    const resumo = obterResumoVendaAtual();
    const total = resumo.totalFinal;
    const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    const faltante = total - totalPago;
    
    // Aceitar diferença de até 0.01 devido a arredondamento
    if (valor > faltante + TOLERANCIA_FECHAMENTO) {
        // Se pagou a mais em dinheiro, permite (gera troco)
        if (forma !== 'dinheiro') {
            mostrarNotificacao(`Valor maior que o restante (R$ ${faltante.toFixed(2)})!`, 'error');
            return;
        }
    }
    
    // Adicionar pagamento
    pagamentos.push({ forma, valor });
    
    // Fechar modal de forma de pagamento
    fecharModalFormaPagamento();
    
    // Limpar input de valor
    const valorInput = document.getElementById('valorPagamento');
    if (valorInput.resetarValor) {
        valorInput.resetarValor();
    } else {
        valorInput.value = '';
    }
    
    // Atualizar interface
    atualizarPagamentos();
    
    // Verificar se pagamento está completo
    const novoTotalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    const diferencaFinal = total - novoTotalPago;
    
    // Usar tolerância de 0.01 para compensar erros de arredondamento
    if (diferencaFinal <= TOLERANCIA_FECHAMENTO) {
        // Pagamento completo, mostrar modal de confirmação
        setTimeout(() => {
            mostrarModalConfirmacaoVenda();
        }, 300);
    } else {
        // Focar no input para próximo pagamento
        setTimeout(() => {
            document.getElementById('valorPagamento').focus();
        }, 100);
    }
}

function adicionarPagamento() {
    const forma = document.getElementById('formaPagamento').value;
    const valorInput = document.getElementById('valorPagamento');
    const valor = valorInput.getValorDecimal ? valorInput.getValorDecimal() : parseFloat(valorInput.value.replace(',', '.'));
    
    if (!valor || valor <= 0) {
        mostrarNotificacao('Digite um valor válido!', 'error');
        return;
    }
    
    const resumo = obterResumoVendaAtual();
    const total = resumo.totalFinal;
    const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    const faltante = total - totalPago;
    
    // Aceitar diferença de até 0.01 devido a arredondamento
    if (valor > faltante + TOLERANCIA_FECHAMENTO) {
        // Se pagou a mais em dinheiro, permite (gera troco)
        if (forma !== 'dinheiro') {
            mostrarNotificacao(`Valor maior que o restante (R$ ${faltante.toFixed(2)})!`, 'error');
            return;
        }
    }
    
    // Adicionar pagamento
    pagamentos.push({ forma, valor });
    
    // Limpar input e focar
    if (valorInput.resetarValor) {
        valorInput.resetarValor();
    } else {
        valorInput.value = '';
    }
    valorInput.focus();
    
    // Atualizar interface
    atualizarPagamentos();
}

function mostrarModalConfirmacaoVenda() {
    const total = obterResumoVendaAtual().totalFinal;
    const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    const troco = Math.max(0, totalPago - total);
    const temDinheiro = pagamentos.some(p => p.forma === 'dinheiro');
    
    document.getElementById('totalPagoConfirmacao').textContent = `R$ ${totalPago.toFixed(2)}`;
    
    if (temDinheiro && troco > 0) {
        document.getElementById('trocoConfirmacao').style.display = 'block';
        document.getElementById('trocoValorConfirmacao').textContent = `R$ ${troco.toFixed(2)}`;
    } else {
        document.getElementById('trocoConfirmacao').style.display = 'none';
    }
    
    // 🔄 RESETAR: Garantir que o botão está no estado inicial
    const btnConfirmar = document.querySelector('#confirmacaoVendaModal .btn-success');
    if (btnConfirmar) {
        btnConfirmar.disabled = false;
        btnConfirmar.style.opacity = '1';
        btnConfirmar.style.cursor = 'pointer';
        btnConfirmar.innerHTML = '✓ CONFIRMAR [Enter]';
    }
    
    document.getElementById('confirmacaoVendaModal').classList.add('active');
}

function atualizarEstadoBotoesVenda(processando) {
    const btnConfirmarModal = document.querySelector('#confirmacaoVendaModal .btn-success');
    if (btnConfirmarModal) {
        btnConfirmarModal.disabled = processando;
        btnConfirmarModal.style.opacity = processando ? '0.6' : '1';
        btnConfirmarModal.style.cursor = processando ? 'not-allowed' : 'pointer';
        btnConfirmarModal.innerHTML = processando ? '⏳ Processando venda...' : '✓ CONFIRMAR [Enter]';
    }

    const btnConfirmarFinalizacao = document.getElementById('btnConfirmarVenda');
    if (btnConfirmarFinalizacao) {
        btnConfirmarFinalizacao.disabled = processando;
        btnConfirmarFinalizacao.style.opacity = processando ? '0.6' : '1';
        btnConfirmarFinalizacao.style.cursor = processando ? 'not-allowed' : 'pointer';
    }
}

function iniciarProcessamentoVenda() {
    if (processandoVenda) {
        console.warn('⚠️ Venda já está sendo processada - ignorando requisição duplicada');
        return false;
    }

    processandoVenda = true;
    atualizarEstadoBotoesVenda(true);
    return true;
}

function finalizarProcessamentoVenda() {
    processandoVenda = false;
    atualizarEstadoBotoesVenda(false);
    console.log('🔓 Venda desbloqueada para novo processamento');
}

function confirmarVendaFinal() {
    if (!iniciarProcessamentoVenda()) {
        return;
    }

    // Fechar modal ANTES de processar (evita múltiplos Enter)
    document.getElementById('confirmacaoVendaModal').classList.remove('active');
    
    // Mostrar loading no PDV
    mostrarNotificacao('⏳ Processando venda...', 'info');
    
    // Processar venda
    confirmarVenda({ jaBloqueada: true });
}

function cancelarConfirmacaoVenda() {
    document.getElementById('confirmacaoVendaModal').classList.remove('active');
    // Focar no input novamente
    setTimeout(() => {
        document.getElementById('valorPagamento').focus();
    }, 100);
}

function removerPagamento(index) {
    pagamentos.splice(index, 1);
    atualizarPagamentos();
}

function atualizarPagamentos() {
    const resumo = obterResumoVendaAtual();
    const total = resumo.totalFinal;
    const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
    const faltante = total - totalPago;
    const troco = totalPago - total;
    const temDinheiro = pagamentos.some(p => p.forma === 'dinheiro');
    const trocoSemDinheiro = troco > TOLERANCIA_FECHAMENTO && !temDinheiro;

    atualizarResumoDescontoManual();
        
    // Atualizar totais
    document.getElementById('totalPago').textContent = `R$ ${totalPago.toFixed(2)}`;
    document.getElementById('faltaPagar').textContent = `R$ ${Math.max(0, faltante).toFixed(2)}`;
    
    // Mudar cor do "Falta Pagar" e adicionar mensagem quando completo
    const faltaPagarDiv = document.getElementById('faltaPagar').parentElement;
    if (faltante <= TOLERANCIA_FECHAMENTO) {
        document.getElementById('faltaPagar').style.color = '#28a745';
        document.getElementById('faltaPagar').textContent = '✓ PAGO';
        faltaPagarDiv.style.background = '#d4edda';
        faltaPagarDiv.style.padding = '10px';
        faltaPagarDiv.style.borderRadius = '8px';
    } else {
        document.getElementById('faltaPagar').style.color = '#dc3545';
        faltaPagarDiv.style.background = 'transparent';
        faltaPagarDiv.style.padding = '0';
    }
    
    // Mostrar troco se necessário
    if (temDinheiro && troco > TOLERANCIA_FECHAMENTO) {
        document.getElementById('trocoSection').style.display = 'block';
        document.getElementById('troco').textContent = `R$ ${troco.toFixed(2)}`;
    } else {
        document.getElementById('trocoSection').style.display = 'none';
    }
    
    // Habilitar botão confirmar se pagamento completo
    const btnConfirmar = document.getElementById('btnConfirmarVenda');
    btnConfirmar.disabled = totalPago + TOLERANCIA_FECHAMENTO < total || trocoSemDinheiro;
    
    // Mudar aparência do botão quando pagamento estiver completo
    if (totalPago + TOLERANCIA_FECHAMENTO >= total && !trocoSemDinheiro) {
        btnConfirmar.style.background = '#28a745';
        btnConfirmar.style.borderColor = '#28a745';
        btnConfirmar.style.animation = 'pulse 1.5s infinite';
        btnConfirmar.innerHTML = '✓ CONFIRMAR VENDA [Enter] ✓';
    } else {
        btnConfirmar.style.background = '#6c757d';
        btnConfirmar.style.borderColor = '#6c757d';
        btnConfirmar.style.animation = 'none';
        btnConfirmar.innerHTML = '✓ CONFIRMAR VENDA [Enter]';
    }

    if (trocoSemDinheiro) {
        document.getElementById('faltaPagar').style.color = '#dc3545';
        document.getElementById('faltaPagar').textContent = 'Ajuste forma pagto';
        faltaPagarDiv.style.background = '#f8d7da';
        faltaPagarDiv.style.padding = '10px';
        faltaPagarDiv.style.borderRadius = '8px';
    }
    
    // Renderizar lista de pagamentos
    const lista = document.getElementById('listaPagamentos');
    if (pagamentos.length === 0) {
        lista.innerHTML = '<p style="text-align: center; color: #999; padding: 10px; font-size: 14px;">Nenhuma forma de pagamento adicionada</p>';
    } else {
        const icones = {
            'dinheiro': '💵',
            'debito': '💳',
            'credito': '💳',
            'pix': '📱'
        };
        
        const nomes = {
            'dinheiro': 'Dinheiro',
            'debito': 'Débito',
            'credito': 'Crédito',
            'pix': 'PIX'
        };
        
        lista.innerHTML = pagamentos.map((p, i) => `
            <div style="background: #fff; border: 1px solid #ddd; padding: 10px; border-radius: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <span style="font-size: 18px; margin-right: 8px;">${icones[p.forma]}</span>
                    <strong>${nomes[p.forma]}</strong>
                    <span style="color: #666; margin-left: 10px;">R$ ${p.valor.toFixed(2)}</span>
                </div>
                <button onclick="removerPagamento(${i})" style="background: #dc3545; color: white; border: none; padding: 5px 10px; border-radius: 4px; cursor: pointer; font-size: 12px;">
                    ✕ Remover
                </button>
            </div>
        `).join('');
    }
}

// Função para inicializar os event listeners do modal de finalização
function inicializarInputPagamento() {
    const valorPagamentoInput = document.getElementById('valorPagamento');
    if (valorPagamentoInput) {
        // Formatar valor ao digitar (estilo PDV - centavos primeiro)
        let valorCentavos = 0;
        
        valorPagamentoInput.addEventListener('keydown', function(e) {
            // Não processar teclas se o modal de forma de pagamento estiver aberto
            const modalFormaPagamento = document.getElementById('formaPagamentoModal');
            if (modalFormaPagamento && modalFormaPagamento.classList.contains('active')) {
                return;
            }
            
            // Permitir teclas de navegação e controle
            if (e.key === 'Enter') {
                e.preventDefault();
                
                // Verificar se o pagamento já está completo
                const total = obterResumoVendaAtual().totalFinal;
                const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
                
                // Se pagamento já está completo e não tem valor digitado, confirma a venda
                if (totalPago + TOLERANCIA_FECHAMENTO >= total && valorCentavos === 0) {
                    mostrarModalConfirmacaoVenda();
                    return;
                }
                
                const valor = valorCentavos / 100;
                
                if (!valor || valor <= 0) {
                    // Se não digitou valor mas pagamento está completo, mostra confirmação
                    if (totalPago + TOLERANCIA_FECHAMENTO >= total) {
                        mostrarModalConfirmacaoVenda();
                        return;
                    }
                    mostrarNotificacao('Digite um valor válido!', 'error');
                    return;
                }
                
                // Abrir modal de seleção de forma de pagamento
                abrirModalFormaPagamento(valor);
                return;
            }
            
            // Permitir Backspace, Delete, Tab, Escape, Arrow keys
            if (['Backspace', 'Delete', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                if (e.key === 'Backspace') {
                    e.preventDefault();
                    valorCentavos = Math.floor(valorCentavos / 10);
                    this.value = formatarMoeda(valorCentavos);
                }
                return;
            }
            
            // Apenas permitir números
            if (e.key >= '0' && e.key <= '9') {
                e.preventDefault();
                valorCentavos = (valorCentavos * 10) + parseInt(e.key);
                this.value = formatarMoeda(valorCentavos);
            } else if (e.key.length === 1) {
                // Bloquear outras teclas
                e.preventDefault();
            }
        });
        
        // Limpar valor ao focar
        valorPagamentoInput.addEventListener('focus', function() {
            if (this.value === '' || this.value === '0,00') {
                valorCentavos = 0;
                this.value = '0,00';
            }
        });
        
        // Função auxiliar para formatar
        function formatarMoeda(centavos) {
            const reais = Math.floor(centavos / 100);
            const cents = centavos % 100;
            return `${reais},${cents.toString().padStart(2, '0')}`;
        }
        
        // Função para obter valor em decimal
        valorPagamentoInput.getValorDecimal = function() {
            return valorCentavos / 100;
        };
        
        // Função para resetar valor
        valorPagamentoInput.resetarValor = function() {
            valorCentavos = 0;
            this.value = '';
        };
    } else {
        console.warn('⚠️ Input de pagamento não encontrado!');
    }
}

// Inicializar quando os modais forem carregados
document.addEventListener('modalsLoaded', () => {
    inicializarInputPagamento();
});
// Caso os modais já tenham sido carregados antes deste script
if (document.getElementById('valorPagamento')) {
    inicializarInputPagamento();
}

async function confirmarVenda(opcoes = {}) {
    const { jaBloqueada = false } = opcoes;
    const bloqueioAtivado = jaBloqueada ? true : iniciarProcessamentoVenda();

    if (!bloqueioAtivado) {
        return;
    }

    try {
        if (!caixaAberto) {
            mostrarNotificacao('⚠️ Caixa fechado! Não é possível finalizar a venda.', 'error');
            return;
        }

        const resumo = obterResumoVendaAtual();
        const subtotal = resumo.subtotalBruto;
        const total = resumo.totalFinal;
        const itensVenda = montarItensVendaComDescontoManual();
        const totalPago = pagamentos.reduce((sum, p) => sum + p.valor, 0);
        const diferenca = total - totalPago;
        const troco = Math.max(0, totalPago - total);
        const temDinheiro = pagamentos.some((p) => p.forma === 'dinheiro');
        
        if (diferenca > TOLERANCIA_FECHAMENTO) {
            mostrarNotificacao('Pagamento insuficiente!', 'error');
            return;
        }
        
        if (pagamentos.length === 0) {
            mostrarNotificacao('Adicione pelo menos uma forma de pagamento!', 'error');
            return;
        }

        if (troco > TOLERANCIA_FECHAMENTO && !temDinheiro) {
            mostrarNotificacao('Troco so e permitido quando houver pagamento em dinheiro.', 'error');
            return;
        }

        if (!serverOnline) {
            await verificarConexao();
            if (!serverOnline) {
                mostrarNotificacao('Servidor offline! Não foi possível finalizar.', 'error');
                return;
            }
        }

        console.log('📤 Enviando venda para API...');
        
        const response = await fetch(`${API_URL}/vendas`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                itens: itensVenda,
                subtotal: subtotal,
                desconto: resumo.descontoGeral,
                total: total,
                valor_pago: totalPago,
                troco: troco,
                desconto_manual_total_tipo: resumo.descontoTotalAplicado > 0 ? descontoManual.total.tipo : null,
                desconto_manual_total_valor: resumo.descontoTotalAplicado > 0 ? Number(descontoManual.total.valor) || 0 : 0,
                desconto_manual_total_aplicado: resumo.descontoTotalAplicado,
                desconto_manual_itens_aplicado: resumo.descontoItemAplicado,
                formas_pagamento: pagamentos
            })
        });

        const result = await response.json();

        if (!response.ok || result.success === false) {
            throw new Error(result.message || result.error || 'Erro ao finalizar venda');
        }
        
        console.log('✅ Venda processada com sucesso:', result.vendaId);

        mostrarNotificacao('✓ Venda finalizada com sucesso!', 'success');
        
        // Atualizar total de vendas no caixa
        if (caixaAberto) {
            caixaData.totalVendas += total;
            caixaData.movimentacoes.push({
                tipo: 'venda',
                valor: total,
                dataHora: new Date(),
                observacao: `Venda - ${carrinho.length} item(ns)`
            });
            salvarEstadoCaixa();
        }
        
        // Guardar dados da venda para o cupom
        const dadosVenda = {
            numeroVenda: result.vendaId || '0000',
            itens: itensVenda,
            subtotal: subtotal,
            desconto: resumo.descontoGeral,
            total: total,
            formasPagamento: [...pagamentos],
            troco: troco,
            operador: caixaData.operador || 'Sistema'
        };

        const contextoDividaAtual = dividaEmQuitacao;
        if (contextoDividaAtual?.id) {
            const assinaturaAtualCarrinho = gerarAssinaturaCarrinho();
            if (assinaturaAtualCarrinho === contextoDividaAtual.assinaturaCarrinho) {
                try {
                    const quitacaoResponse = await fetch(`${API_URL}/dividas-funcionarios/${contextoDividaAtual.id}/confirmar-pagamento`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ venda_id: result.vendaId })
                    });

                    const quitacaoResult = await quitacaoResponse.json();
                    if (!quitacaoResponse.ok || !quitacaoResult.success) {
                        throw new Error(quitacaoResult.message || 'Falha ao marcar dívida como paga');
                    }

                    mostrarNotificacao(`✅ Dívida de ${contextoDividaAtual.funcionarioNome || 'funcionário'} marcada como paga.`, 'success');
                } catch (quitacaoError) {
                    console.error('Erro ao confirmar quitação da dívida:', quitacaoError);
                    mostrarNotificacao('Venda concluída, mas a dívida não foi marcada como paga. Verifique na lista.', 'error');
                }
            } else {
                mostrarNotificacao('Venda concluída, mas a dívida não foi quitada automaticamente porque o carrinho foi alterado.', 'info');
            }
        }
        
        carrinho = [];
        pagamentos = [];
        resetarDescontosManuais();
        limparContextoDividaEmQuitacao();
        atualizarCarrinho();
        fecharModal();
        
        // Mostrar cupom apenas se habilitado nas configurações
        if (configuracoes.imprimirCupom !== false) {
            mostrarCupom(dadosVenda);
        }
    } catch (error) {
        console.error('❌ Erro ao finalizar venda:', error);
        mostrarNotificacao(error.message || 'Erro ao finalizar venda', 'error');
    } finally {
        finalizarProcessamentoVenda();
    }
}

function mostrarCupom(dados) {
    // Preencher data e hora
    const agora = new Date();
    document.getElementById('cupomDataHora').textContent = agora.toLocaleString('pt-BR');
    document.getElementById('cupomNumeroVenda').textContent = String(dados.numeroVenda).padStart(4, '0');
    
    // Preencher itens
    const itensHtml = dados.itens.map(item => {
        const temDesconto = item.desconto_percentual && item.desconto_percentual > 0;
        const precoOriginal = item.preco_original || item.preco;
        
        return `
        <div style="margin-bottom: 8px;">
            <div style="display: flex; justify-content: space-between;">
                <span>${item.nome}</span>
            </div>
            <div style="display: flex; justify-content: space-between; color: #666; padding-left: 10px;">
                ${temDesconto ? 
                    `<span>${item.quantidade} x <s>R$ ${precoOriginal.toFixed(2)}</s> R$ ${item.preco.toFixed(2)} (-${item.desconto_percentual}%)</span>`
                    :
                    `<span>${item.quantidade} x R$ ${item.preco.toFixed(2)}</span>`
                }
                <span>R$ ${(Number.isFinite(Number(item.subtotal)) ? Number(item.subtotal) : (item.preco * item.quantidade)).toFixed(2)}</span>
            </div>
        </div>
    `;
    }).join('');
    document.getElementById('cupomItens').innerHTML = itensHtml;
    
    // Preencher totais
    document.getElementById('cupomSubtotal').textContent = `R$ ${dados.subtotal.toFixed(2)}`;
    document.getElementById('cupomTotal').textContent = `R$ ${dados.total.toFixed(2)}`;
    
    // Mostrar desconto se houver
    if (dados.desconto > 0) {
        document.getElementById('cupomDescontoDiv').style.display = 'block';
        document.getElementById('cupomDesconto').textContent = `-R$ ${dados.desconto.toFixed(2)}`;
    } else {
        document.getElementById('cupomDescontoDiv').style.display = 'none';
    }
    
    // Preencher formas de pagamento
    const nomes = {
        'dinheiro': 'Dinheiro',
        'debito': 'Cartão Débito',
        'credito': 'Cartão Crédito',
        'pix': 'PIX'
    };
    
    const formasHtml = dados.formasPagamento.map(fp => `
        <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
            <span>${nomes[fp.forma]}:</span>
            <span>R$ ${fp.valor.toFixed(2)}</span>
        </div>
    `).join('');
    document.getElementById('cupomFormasPagamento').innerHTML = formasHtml;
    
    // Mostrar troco se houver
    if (dados.troco > 0) {
        document.getElementById('cupomTrocoDiv').style.display = 'block';
        document.getElementById('cupomTroco').textContent = `R$ ${dados.troco.toFixed(2)}`;
    } else {
        document.getElementById('cupomTrocoDiv').style.display = 'none';
    }
    
    // Preencher operador
    document.getElementById('cupomOperador').textContent = dados.operador;
    
    // Abrir modal
    abrirModal('cupomModal');
    
    // Obter configurações (usar valores padrão se não definidos)
    const tempoRenderizacao = (typeof configuracoes !== 'undefined' && configuracoes.tempoRenderizacaoCupom) || 500;
    const tempoFechamento = (typeof configuracoes !== 'undefined' && configuracoes.tempoFechamentoCupom) || 500;
    const timeoutFallback = (typeof configuracoes !== 'undefined' && configuracoes.timeoutFallbackCupom) || 3000;
    
    // Imprimir automaticamente após delay configurável (para renderizar o conteúdo)
    setTimeout(() => {
        
        let impressaoConcluida = false;
        let timeoutId;
        
        // Função para fechar o cupom
        const fecharCupom = (motivo) => {
            if (impressaoConcluida) return; // Evitar fechar duas vezes
            impressaoConcluida = true;
            
            // Limpar timeout
            clearTimeout(timeoutId);
            
            // Remover listener
            window.removeEventListener('afterprint', handleAfterPrint);
            
            // Fechar modal após tempo configurado
            setTimeout(() => {
                fecharModal('cupomModal');
            }, tempoFechamento);
        };
        
        // Handler do evento afterprint
        const handleAfterPrint = () => {
            fecharCupom('afterprint');
        };
        
        // Adicionar listener para depois da impressão
        window.addEventListener('afterprint', handleAfterPrint);
        
        // Abrir janela de impressão
        window.print();
        
        // Fallback: se o evento não funcionar, fechar após timeout configurável
        timeoutId = setTimeout(() => {
            if (!impressaoConcluida) {
                fecharCupom('timeout fallback');
            }
        }, timeoutFallback);
    }, tempoRenderizacao);
}

function imprimirCupom() {
    window.print();
}

function cancelarVenda() {
    if (carrinho.length === 0) {
        mostrarNotificacao('Não há venda para cancelar!', 'error');
        return;
    }

    if (confirm('Deseja realmente cancelar esta venda? Os pagamentos também serão cancelados.')) {
        carrinho = [];
        pagamentos = []; // Limpar pagamentos ao cancelar venda
        resetarDescontosManuais();
        limparContextoDividaEmQuitacao();
        atualizarCarrinho();
        mostrarNotificacao('Venda e pagamentos cancelados!', 'info');
        searchInput.focus();
    }
}

// ==================== DÍVIDAS DE FUNCIONÁRIOS ====================

async function carregarFuncionariosParaDivida() {
    const response = await fetch(`${API_URL}/funcionarios?ativo=true`);
    const data = await response.json();

    if (!response.ok || !data.success) {
        throw new Error(data.message || 'Erro ao carregar funcionários');
    }

    funcionariosDividaLista = data.data || [];
    const select = document.getElementById('dividaFuncionarioSelect');

    if (!select) {
        return;
    }

    const opcoes = ['<option value="">Selecione o funcionário</option>'];
    for (const funcionario of funcionariosDividaLista) {
        opcoes.push(`<option value="${funcionario.id}">${funcionario.nome}</option>`);
    }

    select.innerHTML = opcoes.join('');
}

function renderizarItensDividaDoCarrinho() {
    const resumo = document.getElementById('resumoDividaFuncionario');
    const lista = document.getElementById('listaItensDividaFuncionario');

    if (!resumo || !lista) {
        return;
    }

    const quantidadeTotal = carrinho.reduce((sum, item) => sum + Number(item.quantidade || 0), 0);
    const total = calcularTotalCarrinho();
    resumo.innerHTML = `<strong>Itens no carrinho:</strong> ${quantidadeTotal} • <strong>Total:</strong> R$ ${total.toFixed(2)}`;

    if (carrinho.length === 0) {
        lista.innerHTML = '<p style="text-align:center;color:#666;padding:18px;">Carrinho vazio.</p>';
        return;
    }

    lista.innerHTML = carrinho.map((item) => `
        <div style="display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #f0f0f0;">
            <div>
                <div style="font-weight:600;color:#333;">${item.nome}</div>
                <div style="font-size:12px;color:#666;">Código: ${item.codigo || '-'}</div>
            </div>
            <div style="text-align:right;white-space:nowrap;">
                <div>${item.quantidade} x R$ ${Number(item.preco).toFixed(2)}</div>
                <div style="font-weight:700;">R$ ${obterSubtotalItem(item).toFixed(2)}</div>
            </div>
        </div>
    `).join('');
}

async function abrirRegistrarDividaFuncionario() {
    if (!caixaAberto) {
        mostrarNotificacao('⚠️ Caixa fechado! Abra o caixa antes de registrar dívida.', 'error');
        return;
    }

    if (carrinho.length === 0) {
        mostrarNotificacao('Adicione produtos no carrinho para registrar a dívida.', 'error');
        return;
    }

    if (!serverOnline) {
        await verificarConexao();
        if (!serverOnline) {
            mostrarNotificacao('Servidor offline!', 'error');
            return;
        }
    }

    try {
        await carregarFuncionariosParaDivida();
        document.getElementById('dividaFuncionarioObservacao').value = '';
        renderizarItensDividaDoCarrinho();
        abrirModal('registrarDividaFuncionarioModal');
    } catch (error) {
        console.error('Erro ao abrir registro de dívida:', error);
        mostrarNotificacao(error.message || 'Erro ao carregar funcionários', 'error');
    }
}

async function confirmarRegistroDividaFuncionario() {
    if (carrinho.length === 0) {
        mostrarNotificacao('Carrinho vazio. Nada para registrar.', 'error');
        return;
    }

    const funcionarioId = Number(document.getElementById('dividaFuncionarioSelect')?.value || 0);
    if (!funcionarioId) {
        mostrarNotificacao('Selecione o funcionário.', 'error');
        return;
    }

    const observacao = document.getElementById('dividaFuncionarioObservacao')?.value?.trim() || null;

    const itens = carrinho.map((item) => ({
        codigo_barras: item.codigo,
        nome_produto: item.nome,
        quantidade: Number(item.quantidade),
        preco_unitario: Number(item.preco),
        subtotal: Number(obterSubtotalItem(item))
    }));

    try {
        const response = await fetch(`${API_URL}/dividas-funcionarios`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                funcionario_id: funcionarioId,
                observacoes: observacao,
                itens
            })
        });

        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Erro ao registrar dívida');
        }

        carrinho = [];
        pagamentos = [];
        resetarDescontosManuais();
        limparContextoDividaEmQuitacao();
        atualizarCarrinho();
        fecharModal('registrarDividaFuncionarioModal');
        mostrarNotificacao('✅ Dívida registrada com sucesso!', 'success');
    } catch (error) {
        console.error('Erro ao registrar dívida:', error);
        mostrarNotificacao(error.message || 'Erro ao registrar dívida', 'error');
    }
}

async function carregarDividasFuncionariosPendentes() {
    const status = document.getElementById('filtroStatusDividaFuncionario')?.value || 'pendente';
    const lista = document.getElementById('listaDividasFuncionariosPendentes');
    if (!lista) {
        return;
    }

    lista.innerHTML = '<p style="text-align:center;color:#666;padding:20px;">Carregando dívidas...</p>';

    const response = await fetch(`${API_URL}/dividas-funcionarios?status=${encodeURIComponent(status)}`);
    const data = await response.json();

    if (!response.ok || !data.success) {
        throw new Error(data.message || 'Erro ao carregar dívidas');
    }

    dividasFuncionariosLista = data.data || [];
    preencherFiltroFuncionarioDividaFuncionario(dividasFuncionariosLista);
    filtrarDividasFuncionariosPendentes();
}

function preencherFiltroFuncionarioDividaFuncionario(dividas) {
    const select = document.getElementById('filtroFuncionarioIdDividaFuncionario');
    if (!select) {
        return;
    }

    const valorAtual = select.value || 'todos';
    const funcionariosMap = new Map();

    for (const divida of dividas) {
        const id = Number(divida.funcionario_id);
        if (Number.isFinite(id) && id > 0) {
            funcionariosMap.set(id, divida.funcionario_nome || `Funcionário ${id}`);
        }
    }

    const opcoes = ['<option value="todos">Todos os funcionários</option>'];
    Array.from(funcionariosMap.entries())
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'pt-BR'))
        .forEach(([id, nome]) => {
            opcoes.push(`<option value="${id}">${nome}</option>`);
        });

    select.innerHTML = opcoes.join('');
    if (valorAtual !== 'todos' && funcionariosMap.has(Number(valorAtual))) {
        select.value = valorAtual;
    } else {
        select.value = 'todos';
    }
}

function operadorPodeVerValorDivida(divida, usuarioLogado, isAdmin) {
    // O backend já retorna apenas dívidas autorizadas para o operador logado.
    return true;
}

function atualizarResumoDividasFuncionario(dados, usuarioLogado, isAdmin) {
    const totalEl = document.getElementById('totalDividasFiltradas');
    const qtdEl = document.getElementById('qtdDividasFiltradas');

    const possuiValorNaoAutorizado = dados.some((divida) => !operadorPodeVerValorDivida(divida, usuarioLogado, isAdmin));
    const total = dados.reduce((sum, divida) => {
        if (!operadorPodeVerValorDivida(divida, usuarioLogado, isAdmin)) {
            return sum;
        }
        return sum + Number(divida.total_valor || 0);
    }, 0);

    if (totalEl) {
        if (!isAdmin && possuiValorNaoAutorizado) {
            totalEl.textContent = 'R$ *****';
            totalEl.title = 'Total oculto por conter dívidas de outros operadores';
        } else {
            totalEl.textContent = `R$ ${total.toFixed(2)}`;
            totalEl.title = '';
        }
    }

    if (qtdEl) {
        qtdEl.textContent = String(dados.length);
    }
}

function filtrarDividasFuncionariosPendentes() {
    const lista = document.getElementById('listaDividasFuncionariosPendentes');
    if (!lista) {
        return;
    }

    const termo = (document.getElementById('filtroBuscaDividaFuncionario')?.value || '').trim().toLowerCase();
    const filtroFuncionario = document.getElementById('filtroFuncionarioIdDividaFuncionario')?.value || 'todos';
    const usuario = getUsuarioLogado ? getUsuarioLogado() : null;
    const isAdmin = usuario?.role === 'admin';

    const dados = dividasFuncionariosLista.filter((divida) => {
        if (termo && !String(divida.funcionario_nome || '').toLowerCase().includes(termo)) {
            return false;
        }

        if (filtroFuncionario !== 'todos' && String(divida.funcionario_id || '') !== String(filtroFuncionario)) {
            return false;
        }

        return true;
    });

    atualizarResumoDividasFuncionario(dados, usuario, isAdmin);

    if (dados.length === 0) {
        lista.innerHTML = '<p style="text-align:center;color:#666;padding:20px;">Nenhuma dívida encontrada.</p>';
        return;
    }

    lista.innerHTML = dados.map((divida) => {
        const podeVerValor = operadorPodeVerValorDivida(divida, usuario, isAdmin);
        const dataRegistro = new Date(divida.data_registro).toLocaleString('pt-BR');
        const badgeStatus = divida.status === 'pendente'
            ? '<span style="background:#fff3cd;color:#856404;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;">Pendente</span>'
            : divida.status === 'quitada'
                ? '<span style="background:#d4edda;color:#155724;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;">Quitada</span>'
                : '<span style="background:#f8d7da;color:#721c24;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;">Cancelada</span>';

        const valorRender = podeVerValor
            ? `R$ ${Number(divida.total_valor || 0).toFixed(2)}`
            : 'R$ *****';

        return `
            <div style="border:1px solid #e9ecef;border-radius:8px;padding:12px;margin-bottom:10px;background:#fff;">
                <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                    <div>
                        <div style="font-weight:700;color:#333;">👤 ${divida.funcionario_nome}</div>
                        <div style="font-size:12px;color:#666;">Registro: ${dataRegistro}</div>
                        <div style="font-size:12px;color:#666;">Por: ${divida.usuario_registro_nome || '-'}</div>
                    </div>
                    <div style="text-align:right;">
                        ${badgeStatus}
                        <div style="margin-top:6px;font-weight:700;color:#111;" title="${podeVerValor ? '' : 'Valor oculto para operador'}">${valorRender}</div>
                        <div style="font-size:12px;color:#666;">${Number(divida.total_itens || 0)} item(ns)</div>
                    </div>
                </div>
                ${divida.observacoes ? `<div style="margin-top:8px;font-size:13px;color:#495057;">📝 ${divida.observacoes}</div>` : ''}
                <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                    <button class="btn btn-primary" onclick="detalharDividaFuncionario(${divida.id})">Ver Itens</button>
                    ${divida.status === 'pendente' ? `<button class="btn btn-success" onclick="lancarDividaNoCarrinho(${divida.id})">Lançar no Carrinho</button>` : ''}
                    ${isAdmin && divida.status === 'pendente' ? `<button class="btn btn-danger" onclick="cancelarDividaFuncionarioAdmin(${divida.id})">Cancelar Dívida</button>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

function usuarioPodeAcessarERP() {
    const usuario = getUsuarioLogado ? getUsuarioLogado() : null;
    return usuario?.role === 'admin';
}

function ajustarAcessoERPNoPDV() {
    const botaoERP = document.getElementById('btnMenuERP');
    if (!botaoERP) {
        return;
    }

    if (!usuarioPodeAcessarERP()) {
        botaoERP.style.display = 'none';
    }
}

async function abrirQuitarDividaFuncionario() {
    if (!caixaAberto) {
        mostrarNotificacao('⚠️ Caixa fechado! Abra o caixa antes de quitar dívida.', 'error');
        return;
    }

    if (!serverOnline) {
        await verificarConexao();
        if (!serverOnline) {
            mostrarNotificacao('Servidor offline!', 'error');
            return;
        }
    }

    abrirModal('quitarDividaFuncionarioModal');
    document.getElementById('filtroBuscaDividaFuncionario').value = '';
    const filtroFuncionario = document.getElementById('filtroFuncionarioIdDividaFuncionario');
    if (filtroFuncionario) {
        filtroFuncionario.value = 'todos';
    }

    try {
        await carregarDividasFuncionariosPendentes();
    } catch (error) {
        console.error('Erro ao carregar dívidas:', error);
        const lista = document.getElementById('listaDividasFuncionariosPendentes');
        if (lista) {
            lista.innerHTML = `<p style="text-align:center;color:#dc3545;padding:20px;">${error.message}</p>`;
        }
    }
}

async function detalharDividaFuncionario(dividaId) {
    try {
        const response = await fetch(`${API_URL}/dividas-funcionarios/${dividaId}`);
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Erro ao carregar detalhes da dívida');
        }

        const divida = data.data;
        const usuario = getUsuarioLogado ? getUsuarioLogado() : null;
        const isAdmin = usuario?.role === 'admin';
        const podeVerValor = operadorPodeVerValorDivida(divida, usuario, isAdmin);
        const linhas = (divida.itens || []).map((item) => {
            const subtotal = Number(item.subtotal || 0);
            if (!podeVerValor) {
                return `• ${item.nome_produto} | ${item.quantidade} x R$ ***** = R$ *****`;
            }
            return `• ${item.nome_produto} | ${item.quantidade} x R$ ${Number(item.preco_unitario).toFixed(2)} = R$ ${subtotal.toFixed(2)}`;
        });

        alert([
            `Dívida #${divida.id} - ${divida.funcionario_nome}`,
            '',
            ...linhas
        ].join('\n'));
    } catch (error) {
        console.error('Erro ao detalhar dívida:', error);
        mostrarNotificacao(error.message || 'Erro ao carregar detalhes', 'error');
    }
}

async function lancarDividaNoCarrinho(dividaId) {
    if (carrinho.length > 0) {
        mostrarNotificacao('Esvazie o carrinho antes de lançar uma dívida.', 'error');
        return;
    }

    if (!confirm('Lançar os itens desta dívida no carrinho agora?')) {
        return;
    }

    try {
        const response = await fetch(`${API_URL}/dividas-funcionarios/${dividaId}/lancar-carrinho`, {
            method: 'POST'
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Erro ao lançar dívida no carrinho');
        }

        carrinho = (data.data?.itens || []).map((item) => ({
            codigo: item.codigo,
            nome: item.nome,
            quantidade: Number(item.quantidade),
            preco: Number(item.preco),
            subtotal_exato: Number(item.subtotal_exato),
            desconto_percentual: 0,
            preco_original: null,
            promocao_ativa: false
        }));

        pagamentos = [];
        resetarDescontosManuais();
        dividaEmQuitacao = {
            id: Number(data.data?.divida_id || dividaId),
            funcionarioId: Number(data.data?.funcionario_id || 0),
            funcionarioNome: data.data?.funcionario_nome || '',
            assinaturaCarrinho: gerarAssinaturaCarrinho()
        };
        atualizarCarrinho();
        fecharModal('quitarDividaFuncionarioModal');
        mostrarNotificacao('✅ Itens lançados no carrinho. A dívida será quitada após finalizar a venda.', 'success');

        setTimeout(() => {
            finalizarVenda();
        }, 200);
    } catch (error) {
        console.error('Erro ao lançar dívida no carrinho:', error);
        mostrarNotificacao(error.message || 'Erro ao lançar dívida no carrinho', 'error');
    }
}

async function cancelarDividaFuncionarioAdmin(dividaId) {
    const usuario = getUsuarioLogado ? getUsuarioLogado() : null;
    if (usuario?.role !== 'admin') {
        mostrarNotificacao('Somente admin pode cancelar dívida registrada.', 'error');
        return;
    }

    if (!confirm('Cancelar esta dívida pendente?')) {
        return;
    }

    try {
        const response = await fetch(`${API_URL}/dividas-funcionarios/${dividaId}`, {
            method: 'DELETE'
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Erro ao cancelar dívida');
        }

        mostrarNotificacao('Dívida cancelada com sucesso.', 'success');
        await carregarDividasFuncionariosPendentes();
    } catch (error) {
        console.error('Erro ao cancelar dívida:', error);
        mostrarNotificacao(error.message || 'Erro ao cancelar dívida', 'error');
    }
}

// ==================== HISTÓRICO DE VENDAS ====================

let vendasCompletas = [];

async function abrirHistorico() {
    if (!serverOnline) {
        await verificarConexao();
        if (!serverOnline) {
            mostrarNotificacao('Servidor offline!', 'error');
            return;
        }
    }

    abrirModal('historicoModal');
    const content = document.getElementById('historicoContent');
    content.innerHTML = '<p style="text-align: center; color: #666; padding: 20px;">Carregando vendas...</p>';

    try {
        // ✅ Buscar apenas vendas VÁLIDAS (não canceladas) - padrão da API
        const response = await fetch(`${API_URL}/vendas`);
        if (!response.ok) throw new Error('Erro ao carregar histórico');
        
        // ✅ API /vendas retorna apenas vendas VÁLIDAS (não canceladas) por padrão
        // Para incluir canceladas (auditoria): adicionar ?incluir_canceladas=true
        const payload = await response.json();
        vendasCompletas = extrairListaVendasResposta(payload);
        
        console.log(`📊 Histórico: ${vendasCompletas.length} vendas válidas carregadas`);
        
        // Resetar filtro para "hoje" por padrão
        document.getElementById('filtroPeriodoVendas').value = 'hoje';
        
        // Aplicar filtros (mostra vendas de hoje por padrão)
        aplicarFiltrosVendas();

    } catch (error) {
        console.error('Erro ao carregar histórico:', error);
        content.innerHTML = `
            <div style="text-align: center; padding: 40px; color: #dc3545;">
                <div style="font-size: 48px; margin-bottom: 10px;">⚠️</div>
                <p>Erro ao carregar histórico de vendas</p>
                <p style="font-size: 14px; margin-top: 10px;">${error.message}</p>
            </div>
        `;
    }
}

function aplicarFiltrosVendas() {
    const filtroPeriodo = document.getElementById('filtroPeriodoVendas').value;
    const content = document.getElementById('historicoContent');
    
    let vendasFiltradas = [...vendasCompletas];
    
    // Filtro por período
    if (filtroPeriodo !== 'todos') {
        const hoje = new Date();
        hoje.setHours(0, 0, 0, 0);
        
        vendasFiltradas = vendasFiltradas.filter(venda => {
            const dataVenda = new Date(venda.data_venda.replace(' ', 'T'));
            dataVenda.setHours(0, 0, 0, 0);
            
            if (filtroPeriodo === 'hoje') {
                return dataVenda.getTime() === hoje.getTime();
            } else if (filtroPeriodo === '7dias') {
                const seteDiasAtras = new Date(hoje);
                seteDiasAtras.setDate(hoje.getDate() - 7);
                return dataVenda >= seteDiasAtras;
            } else if (filtroPeriodo === '30dias') {
                const trintaDiasAtras = new Date(hoje);
                trintaDiasAtras.setDate(hoje.getDate() - 30);
                return dataVenda >= trintaDiasAtras;
            }
            return true;
        });
    }
    
    // Atualizar contador
    document.getElementById('contadorVendas').textContent = `${vendasFiltradas.length} venda(s) encontrada(s)`;
    
    // Renderizar vendas filtradas
    renderizarVendas(vendasFiltradas);
}

async function renderizarVendas(vendas) {
    const content = document.getElementById('historicoContent');
    
    if (vendas.length === 0) {
        content.innerHTML = `
            <div style="text-align: center; padding: 40px; color: #666;">
                <div style="font-size: 48px; margin-bottom: 10px;">📊</div>
                <p>Nenhuma venda encontrada no período selecionado</p>
            </div>
        `;
        return;
    }

    // Ordenar vendas da mais recente para a mais antiga
    vendas.sort((a, b) => new Date(b.data_venda) - new Date(a.data_venda));

    let html = '<div style="padding: 10px;">';
    
    for (const venda of vendas) {
        const data = new Date(venda.data_venda.replace(' ', 'T'));
        const dataFormatada = data.toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });

        // Buscar formas de pagamento desta venda
        let formasPagamentoHtml = '';
        try {
            const detalhesResponse = await fetch(`${API_URL}/vendas/${venda.id}`);
            if (detalhesResponse.ok) {
                const detalhes = await detalhesResponse.json();
                if (detalhes.formas_pagamento && detalhes.formas_pagamento.length > 0) {
                    const icones = {
                        'dinheiro': '💵',
                        'debito': '💳',
                        'credito': '💳',
                        'pix': '📱'
                    };
                    const nomes = {
                        'dinheiro': 'Dinheiro',
                        'debito': 'Débito',
                        'credito': 'Crédito',
                        'pix': 'PIX'
                    };
                    formasPagamentoHtml = '<div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #ddd;">';
                    detalhes.formas_pagamento.forEach(fp => {
                        formasPagamentoHtml += `<span style="margin-right: 15px; font-size: 13px;">${icones[fp.forma_pagamento]} ${nomes[fp.forma_pagamento]}: R$ ${parseFloat(fp.valor).toFixed(2)}</span>`;
                    });
                    formasPagamentoHtml += '</div>';
                }
            }
        } catch (e) {
            console.error('Erro ao carregar formas de pagamento:', e);
        }

        html += `
            <div style="background: #f8f9fa; padding: 15px; margin-bottom: 10px; border-radius: 8px; border-left: 4px solid #28a745;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                    <div>
                        <strong style="font-size: 16px;">Venda #${venda.id}</strong>
                        <span style="color: #666; margin-left: 15px;">📅 ${dataFormatada}</span>
                    </div>
                    <div style="font-size: 20px; font-weight: bold; color: #28a745;">
                        R$ ${parseFloat(venda.total).toFixed(2)}
                    </div>
                </div>
                <div style="display: flex; gap: 20px; font-size: 14px; color: #666; margin-bottom: 10px;">
                    <span>💵 Pago: R$ ${parseFloat(venda.valor_pago).toFixed(2)}</span>
                    <span>💰 Troco: R$ ${parseFloat(venda.troco).toFixed(2)}</span>
                    <span>📦 Itens: ${venda.quantidade_itens}</span>
                </div>
                ${formasPagamentoHtml}
                <div style="display: flex; gap: 10px; margin-top: 15px; padding-top: 10px; border-top: 1px solid #ddd;">
                    <button onclick="event.stopPropagation(); confirmarExclusaoVenda(${venda.id})" 
                        style="flex: 1; background: #dc3545; color: white; border: none; padding: 10px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: bold; transition: all 0.2s;"
                        onmouseover="this.style.background='#c82333'" 
                        onmouseout="this.style.background='#dc3545'"
                        title="Excluir venda">
                        🗑️ Excluir Venda
                    </button>
                </div>
            </div>
        `;
    }

    html += '</div>';
    content.innerHTML = html;
}

// Atalhos de teclado globais
document.addEventListener('keydown', function(e) {
    // Atalhos para modal de confirmação de venda
    const modalConfirmacao = document.getElementById('confirmacaoVendaModal');
    if (modalConfirmacao && modalConfirmacao.classList.contains('active')) {
        if (e.key === 'Enter') {
            e.preventDefault();
            confirmarVendaFinal();
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            cancelarConfirmacaoVenda();
            return;
        }
    }

    // Atalhos para formas de pagamento
    const modalFormaPagamento = document.getElementById('formaPagamentoModal');
    if (modalFormaPagamento && modalFormaPagamento.classList.contains('active')) {
        if (e.key === '1') {
            e.preventDefault();
            selecionarFormaPagamentoComValor('dinheiro');
            return;
        }
        if (e.key === '2') {
            e.preventDefault();
            selecionarFormaPagamentoComValor('debito');
            return;
        }
        if (e.key === '3') {
            e.preventDefault();
            selecionarFormaPagamentoComValor('credito');
            return;
        }
        if (e.key === '4') {
            e.preventDefault();
            selecionarFormaPagamentoComValor('pix');
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            fecharModalFormaPagamento();
            return;
        }
    }

    if (e.key === 'F1') {
        e.preventDefault();
        abrirModal('ajudaModal');
        return;
    }
    if (e.key === 'F2') {
        e.preventDefault();
        finalizarVenda();
        return;
    }
    if (e.key === 'F3') {
        e.preventDefault();
        cancelarVenda();
        return;
    }
    if (e.key === 'F4') {
        e.preventDefault();
        abrirCadastro();
        return;
    }
    if (e.key === 'F5') {
        e.preventDefault();
        abrirHistorico();
        return;
    }
    if (e.key === 'F6') {
        e.preventDefault();
        abrirGerenciarProdutos();
        return;
    }
    if (e.key === 'F7') {
        e.preventDefault();
        abrirMenuCaixa();
        return;
    }
    if (e.key === 'F8') {
        e.preventDefault();
        abrirConfiguracoes();
        return;
    }
    if (e.key === 'F9') {
        e.preventDefault();
        abrirBuscaPorNome();
        return;
    }
    if (e.key === 'F10') {
        e.preventDefault();
        if (!usuarioPodeAcessarERP()) {
            mostrarNotificacao('Acesso ao ERP permitido somente para administrador.', 'error');
            return;
        }
        window.open('erp.html', '_blank');
        return;
    }

    // Atalho Delete para remover último item do carrinho
    if (e.key === 'Delete') {
        const modalAberto = document.querySelector('.modal.active');
        const elementoFocado = document.activeElement;
        const focoEmCampo = elementoFocado && (
            elementoFocado.tagName === 'INPUT' ||
            elementoFocado.tagName === 'TEXTAREA' ||
            elementoFocado.isContentEditable
        );

        if (!modalAberto && !focoEmCampo && carrinho.length > 0) {
            e.preventDefault();
            removerUltimoItemComConfirmacao();
            return;
        }
    }

    // Atalho ESC para fechar modals (prioridade do mais recente)
    if (e.key === 'Escape') {
        e.preventDefault();

        const modalAjuda = document.getElementById('ajudaModal');
        const modalConfirmacaoVenda = document.getElementById('confirmacaoVendaModal');
        const modalFormaPg = document.getElementById('formaPagamentoModal');
        const modalFinalizacao = document.getElementById('finalizacaoModal');

        if (modalAjuda && modalAjuda.classList.contains('active')) {
            fecharModal('ajudaModal');
            return;
        }
        if (modalConfirmacaoVenda && modalConfirmacaoVenda.classList.contains('active')) {
            cancelarConfirmacaoVenda();
            return;
        }
        if (modalFormaPg && modalFormaPg.classList.contains('active')) {
            fecharModalFormaPagamento();
            return;
        }
        if (modalFinalizacao && modalFinalizacao.classList.contains('active')) {
            fecharModal('finalizacaoModal');
            return;
        }

        const modaisNivel2 = document.querySelectorAll('.modal-nested-level-2.active');
        if (modaisNivel2.length > 0) {
            const ultimoNivel2 = modaisNivel2[modaisNivel2.length - 1];
            fecharModal(ultimoNivel2.id);
            return;
        }

        const modaisAninhados = document.querySelectorAll('.modal-nested.active');
        if (modaisAninhados.length > 0) {
            const ultimoAninhado = modaisAninhados[modaisAninhados.length - 1];
            fecharModal(ultimoAninhado.id);
            return;
        }

        const modaisPrincipais = document.querySelectorAll('.modal.active:not(.modal-nested)');
        if (modaisPrincipais.length > 0) {
            const ultimoPrincipal = modaisPrincipais[modaisPrincipais.length - 1];
            fecharModal(ultimoPrincipal.id);
        }
    }
});

// Mantém foco no input
setInterval(() => {
    const modalAberto = document.querySelector('.modal.active');
    if (!modalAberto && document.activeElement !== searchInput) {
        searchInput.focus();
    }
}, 1000);

// ==================== EDIÇÃO E EXCLUSÃO DE VENDAS ====================

async function editarVenda(vendaId) {
    console.warn('Edição de vendas desabilitada por segurança operacional.', vendaId);
    mostrarNotificacao('⚠️ Edição de venda desabilitada por segurança operacional.', 'error');
}

async function confirmarExclusaoVenda(vendaId) {
    try {
        // Buscar detalhes da venda
        const response = await fetch(`${API_URL}/vendas/${vendaId}`);
        if (!response.ok) throw new Error('Erro ao carregar venda');
        
        const dados = await response.json();
        const venda = dados.venda;
        
        // Montar mensagem de confirmação
        let mensagem = `🗑️ EXCLUIR VENDA #${vendaId}\n\n`;
        mensagem += `Valor: R$ ${parseFloat(venda.total).toFixed(2)}\n`;
        mensagem += `Itens: ${venda.quantidade_itens}\n\n`;
        mensagem += `⚠️ ATENÇÃO:\n`;
        mensagem += `• O estoque será revertido\n`;
        mensagem += `• O valor será deduzido do caixa (se aberto)\n`;
        mensagem += `• Esta ação NÃO pode ser desfeita\n\n`;
        mensagem += `Digite o motivo da exclusão (ou cancele):`;
        
        const motivo = prompt(mensagem);
        
        if (!motivo || motivo.trim() === '') {
            mostrarNotificacao('Exclusão cancelada', 'info');
            return;
        }
        
        // Confirmar exclusão
        const confirmaFinal = confirm(
            `Tem certeza que deseja excluir a venda #${vendaId}?\n\n` +
            `Motivo: ${motivo}`
        );
        
        if (!confirmaFinal) {
            mostrarNotificacao('Exclusão cancelada', 'info');
            return;
        }
        
        // Excluir venda
        const deleteResponse = await fetch(`${API_URL}/vendas/${vendaId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ motivo: motivo.trim() })
        });
        
        const result = await deleteResponse.json();
        
        if (!result.success) {
            throw new Error(result.error || 'Erro ao excluir venda');
        }
        
        mostrarNotificacao('✅ Venda excluída com sucesso!', 'success');
        
        // Recarregar estado do caixa
        await carregarEstadoCaixa();
        atualizarStatusCaixa();
        
        // Recarregar histórico
        abrirHistorico();
        
    } catch (error) {
        console.error('Erro ao excluir venda:', error);
        mostrarNotificacao(`❌ ${error.message}`, 'error');
    }
}

// Inicialização
verificarConexao();
iniciarMonitoramentoConexao();
atualizarCarrinho();
searchInput.focus();

// Configurar input de quantidade
const quantidadeInput = document.getElementById('quantidadeInput');
if (quantidadeInput) {
    quantidadeInput.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            searchInput.focus();
        }
    });
    
    // Garantir que seja sempre pelo menos 1
    quantidadeInput.addEventListener('change', function() {
        if (this.value < 1 || !this.value) {
            this.value = 1;
        }
    });
}

// Inicializar: carregar configurações primeiro, depois estado do caixa
Promise.all([
    carregarConfiguracoes(),
    carregarEstadoCaixa()
]).then(() => {
    atualizarStatusCaixa();
});

ajustarAcessoERPNoPDV();

// ========================================
// BUSCA DE PRODUTOS POR NOME
// ========================================

let timeoutBusca = null;

function abrirBuscaPorNome() {
    abrirModal('buscarProdutoModal');
    
    // Focar no input após um pequeno delay
    setTimeout(() => {
        const input = document.getElementById('inputBuscaProduto');
        if (input) {
            input.value = '';
            input.focus();
            document.getElementById('resultadosBusca').innerHTML = '<p style="text-align: center; color: #666; padding: 40px;">Digite para buscar produtos...</p>';
        }
    }, 100);
}

async function buscarProdutosPorNome(termo) {
    if (!termo || termo.length < 2) {
        document.getElementById('resultadosBusca').innerHTML = '<p style="text-align: center; color: #666; padding: 40px;">Digite pelo menos 2 caracteres...</p>';
        return;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/buscar?termo=${encodeURIComponent(termo)}`);
        const produtos = await response.json();

        const container = document.getElementById('resultadosBusca');
        
        if (produtos.length === 0) {
            container.innerHTML = '<p style="text-align: center; color: #ff9800; padding: 40px; font-size: 18px;">Nenhum produto encontrado!</p>';
            return;
        }

        container.innerHTML = produtos.map(produto => `
            <div style="
                border: 2px solid #e0e0e0;
                border-radius: 8px;
                padding: 15px;
                margin-bottom: 10px;
                display: flex;
                justify-content: space-between;
                align-items: center;
                background: white;
                transition: all 0.2s;
                cursor: pointer;
            " 
            onmouseover="this.style.borderColor='#667eea'; this.style.background='#f8f9ff'"
            onmouseout="this.style.borderColor='#e0e0e0'; this.style.background='white'"
            onclick="selecionarProdutoBusca('${produto.codigo_barras}')">
                <div style="flex: 1;">
                    <div style="font-size: 18px; font-weight: bold; color: #333; margin-bottom: 5px;">
                        ${produto.nome}
                    </div>
                    <div style="font-size: 14px; color: #666;">
                        <span style="background: #f0f0f0; padding: 4px 8px; border-radius: 4px; margin-right: 10px;">
                            📦 ${produto.codigo_barras || 'Sem código'}
                        </span>
                        <span style="background: ${produto.estoque > 0 ? '#d4edda' : '#f8d7da'}; padding: 4px 8px; border-radius: 4px; color: ${produto.estoque > 0 ? '#155724' : '#721c24'};">
                            Estoque: ${produto.estoque}
                        </span>
                    </div>
                </div>
                <div style="text-align: right;">
                    <div style="font-size: 24px; font-weight: bold; color: #28a745;">
                        R$ ${parseFloat(produto.preco).toFixed(2)}
                    </div>
                    <button onclick="event.stopPropagation(); selecionarProdutoBusca('${produto.codigo_barras}')" 
                        style="
                            background: #28a745;
                            color: white;
                            border: none;
                            padding: 8px 16px;
                            border-radius: 6px;
                            font-size: 14px;
                            font-weight: bold;
                            cursor: pointer;
                            margin-top: 5px;
                        ">
                        ➕ Adicionar
                    </button>
                </div>
            </div>
        `).join('');
    } catch (error) {
        console.error('Erro ao buscar produtos:', error);
        document.getElementById('resultadosBusca').innerHTML = '<p style="text-align: center; color: #dc3545; padding: 40px;">Erro ao buscar produtos!</p>';
    }
}

function selecionarProdutoBusca(codigoBarras) {
    fecharModal('buscarProdutoModal');
    adicionarProduto(codigoBarras);
    setTimeout(() => {
        document.getElementById('searchInput').focus();
    }, 100);
}

// Inicializar busca quando o modal for carregado
document.addEventListener('modalsLoaded', () => {
    const inputBusca = document.getElementById('inputBuscaProduto');
    if (inputBusca) {
        inputBusca.addEventListener('input', function() {
            clearTimeout(timeoutBusca);
            timeoutBusca = setTimeout(() => {
                buscarProdutosPorNome(this.value.trim());
            }, 300);
        });

        inputBusca.addEventListener('keydown', function(e) {
            if (e.key === 'Escape') {
                fecharModal('buscarProdutoModal');
            }
        });
    }
});


