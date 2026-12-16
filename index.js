require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder,
  PermissionFlagsBits, ActivityType, ChannelType, AuditLogEvent,
  MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
  RoleSelectMenuBuilder, UserSelectMenuBuilder, ChannelSelectMenuBuilder,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  MediaGalleryBuilder, MediaGalleryItemBuilder, ModalBuilder, TextInputBuilder,
  TextInputStyle, SectionBuilder, ThumbnailBuilder, AttachmentBuilder,
} = require('discord.js');

// ============================================================
// CONFIG
// ============================================================
const CFG = {
  nome: process.env.BOT_NAME || 'Meu Bot',
  banner: process.env.BANNER_URL || '',
  site: process.env.SITE_URL || '',
};
const V2 = MessageFlags.IsComponentsV2;
const EPH = MessageFlags.Ephemeral;
const S = ButtonStyle.Secondary;
const P = ButtonStyle.Primary;
const OK = ButtonStyle.Success;
const NO = ButtonStyle.Danger;

// ============================================================
// BANCO (JSON)
// ============================================================
const FILE = path.join(__dirname, 'data', 'db.json');
fs.mkdirSync(path.dirname(FILE), { recursive: true });
let data = {};
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
data.guilds ||= {};
data.global ||= {};
let timer;
const flush = () => fs.writeFileSync(FILE, JSON.stringify(data));
const save = () => { clearTimeout(timer); timer = setTimeout(flush, 300); };
process.on('SIGINT', () => { flush(); process.exit(); });
process.on('SIGTERM', () => { flush(); process.exit(); });

const defaults = () => ({
  cor: 0x2b2d31, vendaDM: true, canalSolic: null, canalEstoque: null,
  cargosAdmin: [], permProdutos: { users: [] },
  pos: { msg: 'Obrigado pela compra!', autoReact: false, qrCor1: '#000000', qrCor2: '#ffffff', qrLogo: '' },
  produtos: {}, cupons: {}, vendas: { total: 0, qtd: 0 }, logs: {},
  tk: {
    funcoes: {}, painel: { titulo: 'Central de Atendimento', desc: 'Selecione uma opção para abrir um ticket', banner: '', cor: '' },
    texto: 'Olá {usuario}.\nAguarde um integrante da equipe responder. A conversa é privada: só a equipe tem acesso a este ticket.',
    limite: 5, aberto: true, ateTs: 0, sobrecarga: true, bannerTicket: false, painelMsg: null, abertos: {},
  },
  pay: { ativo: false, pix: 'semi', chave: '', mpToken: '', imap: { email: '', senha: '', remetentes: '', ligado: false, centavos: false } },
  seg: { ativo: false, bloquearBots: true, punicao: 'ban', logs: null, wlCargos: [], wlUsers: [], bloqueados: [], limites: { ban: 3, kick: 3, canais: 3, cargos: 3, webhooks: 3 } },
  fe: {
    auto: {}, sorteios: {},
    auth: { cargo: null, canal: null, logs: null, exigir: false, antiburla: true, v2: true, verificados: [], titulo: 'Verificação', desc: 'Clique no botão abaixo para se verificar.', bloqueio: 'Você precisa se verificar antes de continuar.', botao: 'Verificar', cor: '' },
    repost: { auto: false, hora: '', manualHoje: 0, dia: '', ultimoAuto: '' },
    div: { historico: [] }, asb: { ativo: false, canal: null, punicao: 'apagar' },
    sug: { canal: null, msgs: {} }, bloq: { ativo: false, termos: [], punicao: 'timeout' },
  },
  pedidos: [], // histórico de entregas/compras por cliente
  rankClientes: {}, // userId -> { qtd, total }
  rankProdutos: {}, // pid -> { qtd, total }
  saldo: { users: {}, min: 1, max: 5000, cooldown: 60, metodo: 'auto', canalLog: null },
  lockdown: {}, // channelId -> { clearOnClose: false }
});
const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const fill = (g, d) => { for (const k of Object.keys(d)) { if (g[k] === undefined) g[k] = clone(d[k]); else if (isObj(g[k]) && isObj(d[k])) fill(g[k], d[k]); } };
const G = (gid) => { const g = (data.guilds[gid] ||= {}); fill(g, defaults()); return g; };
const allGuildIds = () => Object.keys(data.guilds);
const db = { G, save, data, allGuildIds };

// ============================================================
// UTILITÁRIOS
// ============================================================
const uid = () => Math.random().toString(36).slice(2, 8);

// ---- PIX BR Code (copia-e-cola) ----
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
    crc &= 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function tlv(id, value) {
  const v = String(value);
  return id + String(v.length).padStart(2, '0') + v;
}
function montarPix({ nome, chave, valor, cidade = 'SAO PAULO', txid = '***' }) {
  const nomeN = (nome || 'RECEBEDOR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 25);
  const cid = (cidade || 'SAO PAULO').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 15);
  const mai = tlv('00', 'BR.GOV.BCB.PIX') + tlv('01', chave);
  let payload = '';
  payload += tlv('00', '01');
  payload += tlv('26', mai);
  payload += tlv('52', '0000');
  payload += tlv('53', '986');
  if (valor && Number(valor) > 0) payload += tlv('54', Number(valor).toFixed(2));
  payload += tlv('58', 'BR');
  payload += tlv('59', nomeN);
  payload += tlv('60', cid);
  payload += tlv('62', tlv('05', String(txid).slice(0, 25)));
  payload += '6304';
  payload += crc16(payload);
  return payload;
}

const money = (n) => 'R$ ' + Number(n || 0).toFixed(2).replace('.', ',');
const parseValor = (s) => { const n = parseFloat(String(s).replace(/[^\d,.-]/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const hex = (s) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s || '').trim()); return m ? parseInt(m[1], 16) : null; };
const hora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const footer = () => `-# ${CFG.nome} | Hoje às ${hora()}`;
const validEmoji = (s) => { s = String(s || '').trim(); if (/^<a?:\w+:\d+>$/.test(s)) return s; return /\p{Extended_Pictographic}/u.test(s) ? s : ''; };
const emo = (e) => { const m = /^<(a?):(\w+):(\d+)>$/.exec(e); return m ? { animated: !!m[1], name: m[2], id: m[3] } : { name: e }; };
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[1!|]/g, 'i').replace(/0/g, 'o').replace(/[$5]/g, 's').replace(/[^a-z0-9]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parseDur = (s) => { const m = /^(\d+)\s*(m|h|d)$/i.exec(String(s).trim()); return m ? +m[1] * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2].toLowerCase()] : null; };
const canalTexto = async (guild, id) => { const c = await guild.channels.fetch(String(id).trim()).catch(() => null); return c?.isTextBased() ? c : null; };
const cor = (g, c) => (c && hex(c) !== null ? hex(c) : g.cor);
const hexStr = (n) => `#${n.toString(16).padStart(6, '0')}`;
const vars = (s, guild, ch) => s.replaceAll('{servidor}', guild.name).replaceAll('{membros}', guild.memberCount).replaceAll('{canal}', `<#${ch.id}>`);

// ============================================================
// COMPONENTES
// ============================================================
const text = (c) => new TextDisplayBuilder().setContent(String(c).slice(0, 4000));
const sep = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = S, emoji) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  if (emoji) b.setEmoji(emo(emoji));
  return b;
};
const link = (url, label) => new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
const box = (cor, ...c) => new ContainerBuilder().setAccentColor(cor ?? 0x2b2d31).addTextDisplayComponents(...c.map(text));
const gallery = (url) => new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url));
const menu = (id, ph, ops, o = {}) => {
  const m = new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph);
  if (o.min !== undefined) m.setMinValues(o.min);
  if (o.max !== undefined) m.setMaxValues(o.max);
  m.addOptions(ops.map(([value, label, d, e]) => {
    const op = new StringSelectMenuOptionBuilder().setValue(String(value)).setLabel(String(label).slice(0, 100));
    if (d) op.setDescription(String(d).slice(0, 100));
    if (e) op.setEmoji(emo(e));
    return op;
  }));
  return row(m);
};
const chanSel = (id, ph, types = [ChannelType.GuildText]) => row(new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).setChannelTypes(types));
const roleSel = (id, ph, o = {}) => row(new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).setMinValues(o.min ?? 0).setMaxValues(o.max ?? 25));
const userSel = (id, ph, o = {}) => row(new UserSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).setMinValues(o.min ?? 0).setMaxValues(o.max ?? 25));
const modal = (id, title, fields) => new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addComponents(
  fields.map(([fid, label, o = {}]) => {
    const t = new TextInputBuilder().setCustomId(fid).setLabel(label.slice(0, 45))
      .setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(o.req !== false);
    if (o.ph) t.setPlaceholder(String(o.ph).slice(0, 100));
    if (o.max) t.setMaxLength(o.max);
    if (o.min) t.setMinLength(o.min);
    if (o.value) t.setValue(String(o.value).slice(0, o.max || 4000));
    return row(t);
  }),
);

// ============================================================
// RESPOSTAS
// ============================================================
const fromMsg = (i) => i.isMessageComponent() || (i.isModalSubmit() && i.isFromMessage());
const show = (i, comps) => (fromMsg(i) ? i.update({ components: comps, flags: V2 }) : i.reply({ components: comps, flags: EPH | V2 }));
const reply = (i, comps) => ((i.deferred || i.replied) ? i.followUp({ components: comps, flags: EPH | V2 }) : i.reply({ components: comps, flags: EPH | V2 }));
const note = (i, msg) => ((i.deferred || i.replied) ? i.followUp({ content: msg, flags: EPH }) : i.reply({ content: msg, flags: EPH }));

const canManage = (i) => {
  if (!i.guild || !i.member) return false;
  const g = G(i.guildId);
  return i.memberPermissions.has('Administrator') || g.permProdutos.users.includes(i.user.id) || g.cargosAdmin.some((r) => i.member.roles.cache.has(r));
};

async function logTo(guild, key, comps) {
  const id = G(guild.id).logs[key];
  const ch = id && (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null));
  if (ch?.isTextBased()) return ch.send({ components: comps, flags: V2 }).catch(() => null);
}

async function askImage(i, prompt) {
  await i.reply({ content: `${prompt} Envie a imagem (.png, .jpg, .jpeg) neste canal em até 1 minuto.`, flags: EPH });
  const col = i.channel.createMessageCollector({ filter: (m) => m.author.id === i.user.id && m.attachments.size > 0, max: 1, time: 60000 });
  return new Promise((res) => col.on('end', (c) => res(c.first() || null)));
}

// ============================================================
// HUB
// ============================================================
const FERR = [
  ['automensagens', 'Automensagens', 'Mensagens que o bot manda sozinho em canais', '⏱️'],
  ['sorteios', 'Sorteios', 'Criar e acompanhar sorteios', '<:star:1563238177651564665>'],
  ['auth', 'Auth', 'Verificação de membros', '<:cadeadoaberto:1545686403428392971>'],
  ['repostagem', 'Repostagem de anúncios', 'Repostar e atualizar os anúncios dos produtos', '<a:greenfallens:1540170448392822891>'],
  ['divulgacao', 'Divulgação', 'Enviar promoções e novidades por DM', '<:anu_vent:1149068985074196490>'],
  ['extras', 'Extras', 'Anti-selfbot, separador de login, 2FA, sugestões...', '<:raio_StorM:1541900278134214799>'],
  ['solicitar', 'Solicitar produto', 'Enviar no canal o painel pros clientes pedirem produtos', '<:text:1564732295749828728>'],
];

const hubMain = () => {
  const out = [text('<:sparkles:1564719152638468229> Chegou novidade no bot! Clique em **Novidades** para ver.')];
  if (CFG.banner) out.push(gallery(CFG.banner));
  out.push(
    row(btn('loja:home', 'Loja', S, '<:store:1564732292566614089>'), btn('tk:painel', 'Painel de Atendimentos', S, '<:silhuetadealcadetelefone:1554636562678026350>')),
    row(btn('cfg:home', 'Configurações', S, '<:configbot:1540717796332273736>'), btn('hub:pers', 'Personalizar', S, '<:emoji_5:1532220235220910212>')),
    menu('hub:tools', 'Mais ferramentas', FERR),
    row(btn('hub:novidades', 'Novidades', P, '<:sparkles:1564719152638468229>'), btn('hub:site', 'Site • NOVO', P, '<:39_link:1532467017788166326>'), btn('hub:ajuda', 'Como usar', S, '<a:white_exclamation:1559989941029830808>')),
  );
  return out;
};

const personalizar = () => [
  box(null, '### <:emoji_5:1532220235220910212> Personalizar', 'Altere a aparência do bot no Discord.'),
  row(btn('hub:icone', 'Alterar ícone', S, '<:image:1564719070656594010>'), btn('hub:banner', 'Alterar banner', S, '<:100Midia_Terra:1549853949316833432>'), btn('hub:atv', 'Atividade', S, '<:ba_controller:1564372981101240391>')),
  row(btn('hub:main', 'Voltar', S, '<:play:1537899434787078286>')),
];

// Presença fixa do bot. A bio do perfil é definida no Discord Developer Portal;
// a API oficial de bots não oferece alteração automática da bio do perfil.
const BOT_BIO = 'Powered by Applications Lirawzx7';
const BOT_STREAMING_NAME = 'Creator - Lirawzx7';
const BOT_STREAMING_URL = process.env.STREAM_URL || 'https://twitch.tv/lirawzx7';

async function applyPresence(client) {
  client.user.setPresence({
    status: 'online',
    activities: [{ name: BOT_STREAMING_NAME, type: ActivityType.Streaming, url: BOT_STREAMING_URL }],
  });
}

async function hubHandle(i, a, r) {
  switch (a) {
    case 'main': return show(i, hubMain());
    case 'tools': return feAbrir(i, i.values[0]);
    case 'pers': return show(i, personalizar());
    case 'icone': case 'banner': {
      const m = await askImage(i, a === 'icone' ? 'Alterar ícone.' : 'Alterar banner.');
      if (!m) return i.editReply({ content: '⏱️ Tempo esgotado.' });
      try {
        const url = m.attachments.first().url;
        if (a === 'icone') await i.client.user.setAvatar(url); else await i.client.user.setBanner(url);
        await i.editReply({ content: '<:checkverde:1564732303345852426> Atualizado.' });
      } catch (e) { await i.editReply({ content: `<:wrong:1564732293812330678> ${e.message}` }); }
      return m.delete().catch(() => {});
    }
    case 'atv':
      return i.reply({
        components: [box(null, '### <:ba_controller:1564372981101240391> Atividade do bot', 'Escolha o status do bot.'), menu('hub:status', 'Escolha o status', [
          ['dnd', 'Não perturbe', 'Bolinha vermelha', '<:negativo:1456887407499808848>'], ['invisible', 'Invisível', 'Parece offline', '<:ponto_cinza:1540449609711878345>'], ['online', 'Online', 'Bolinha verde', '<:5251onlinestatus:1495920321872527440>'],
          ['streaming', 'Transmitindo', 'Bolinha roxa — escolhe o que transmitir', '<:pontoroxo:1473435159259906079>'], ['playing', 'Jogando', 'Escolhe a atividade', '<:ba_controller:1564372981101240391>'],
        ])], flags: 64 | 32768,
      });
    case 'status': {
      const v = i.values[0];
      if (v === 'streaming' || v === 'playing') {
        const f = [['texto', v === 'playing' ? 'O que está jogando?' : 'Título da transmissão', { max: 100 }]];
        if (v === 'streaming') f.push(['url', 'Link (twitch.tv ou youtube.com)', { ph: 'https://twitch.tv/seucanal' }]);
        return i.showModal(modal(`hub:atvm:${v}`, 'Atividade do bot', f));
      }
      db.data.global.presence = { status: v, nome: '', tipo: 'playing', url: '' };
      db.save(); await applyPresence(i.client);
      return note(i, '<:checkverde:1564732303345852426> Status atualizado.');
    }
    case 'atvm': {
      const tipo = r[0];
      db.data.global.presence = { status: 'online', nome: i.fields.getTextInputValue('texto'), tipo, url: tipo === 'streaming' ? i.fields.getTextInputValue('url') : '' };
      db.save(); await applyPresence(i.client);
      return note(i, '<:checkverde:1564732303345852426> Atividade atualizada.');
    }
    case 'novidades': return reply(i, [box(null, '### <:sparkles:1564719152638468229> Novidades', 'Escreva aqui as novidades do seu bot.')]);
    case 'site': return note(i, CFG.site || '<:39_link:1532467017788166326> Defina SITE_URL no .env.');
    case 'ajuda': return reply(i, [box(null, '### <a:white_exclamation:1559989941029830808> Como usar', 'Use `/painel` e navegue pelos botões. Cada tela tem um botão de voltar.',
      '**Loja:** crie produtos, variantes, cupons e poste o anúncio.\n**Atendimento:** crie funções e envie o painel de tickets.\n**Configurações:** cargos, logs, pagamentos e segurança.\n**Mais ferramentas:** automensagens, sorteios, auth e extras.')]);
  }
}

// ============================================================
// LOJA
// ============================================================
const lojaPublico = ['buy', 'cupom', 'm_cupom'];

const lojaHome = () => [
  text('Escolha a opção que deseja.'),
  row(btn('loja:pers', 'Personalizações', S, '<:config:1564719052042014790>'), btn('loja:prods', 'Produtos', P, '<:configbot:1540717796332273736>')),
  row(btn('loja:novo', 'Criar Produto', OK, '<:MAIS:1531358597009637546>'), btn('loja:excluir', 'Excluir Produto', NO, '<:lixeiraxmark:1545530370001469560>')),
  row(btn('loja:perm', 'Permissões', S, '<:user:1564732283993329797>'), btn('hub:main', 'Back', S, '<:play:1537899434787078286>')),
];

const lojaPers = (g) => [
  box(g.cor, '### <:config:1564719052042014790> Personalizações da loja',
    `**Cores do QrCode:** \`${g.pos.qrCor1}\` / \`${g.pos.qrCor2}\`\n**Logo do QrCode:** ${g.pos.qrLogo ? 'definida' : 'não definida'}\n**Auto-React Feedback:** ${g.pos.autoReact ? 'ligado' : 'desligado'}\n**Mensagem pós-venda:**\n${g.pos.msg}`),
  row(btn('loja:logo', 'Logo QrCode', S, '<:pasta:1563968810288029807>'), btn('loja:cor', 'Cor QrCode', S, '<:design:1535029830372819057>')),
  row(btn('loja:pos', 'Mensagem Pós Venda', S, '<:store:1564732292566614089>'), btn('loja:react', 'Auto-React Feedback', g.pos.autoReact ? OK : S, '<:Mystic_CoraoPurple:1387662269147774986>')),
  row(btn('loja:home', 'Voltar', S, '<:play:1537899434787078286>')),
];

const prodScreen = (g, pid) => {
  const p = g.produtos[pid];
  const nc = Object.values(g.cupons).filter((c) => c.produto === pid).length;
  return [
    box(p.cor ? hex(p.cor) : g.cor, `### Título do Produto: ${p.titulo}`, `Descrição do Produto:\n\n${p.desc}`, `Variantes existentes: ${Object.keys(p.variantes).length} | Cupons existentes: ${nc}`, footer()),
    row(btn(`loja:edit:${pid}`, 'Customizar Produto', S, '<:config:1564719052042014790>'), btn(`loja:cup:${pid}`, 'Cupons', S, '<:present:1433169561615863879>')),
    menu(`loja:anuncio:${pid}`, 'Personalizações do Anúncio', [['botao', 'Texto do menu de compra', 'Muda o texto que aparece no menu do anúncio', '<:Snow_Carrinho:1522716182459842650>'], ['rodape', 'Rodapé do anúncio', 'Texto pequeno no fim do anúncio', '<:livroabertocapa:1545640537657311302>']]),
    row(btn(`loja:vnova:${pid}`, 'Criar Variante', OK, '<:MAIS:1531358597009637546>'), btn(`loja:vcfg:${pid}`, 'Configurar Variantes', P, '<:configbot:1540717796332273736>'), btn(`loja:vdel:${pid}`, 'Deletar Variante', NO, '<:lixeiraxmark:1545530370001469560>')),
    row(btn(`loja:postar:${pid}`, 'Postar Anúncio', S, '<:pin:1564719157818171483>'), btn(`loja:atualizar:${pid}`, 'Atualizar Anúncio', S, '<a:greenfallens:1540170448392822891>')),
    row(btn('loja:prods', 'Voltar', S, '<:play:1537899434787078286>')),
  ];
};

const cupomScreen = (g, pid, quem) => {
  const cs = Object.values(g.cupons).filter((c) => c.produto === pid);
  return [
    box(g.cor, '### Painel de Cupons', `Olá ${quem}, selecione abaixo a opção que deseja.`, cs.length ? cs.map((c) => `• \`${c.codigo}\` — ${c.pct}% (${c.usados}/${c.max || '∞'} usos)`).join('\n') : '*Nenhum cupom criado.*', footer()),
    row(btn(`loja:cnovo:${pid}`, 'Criar cupom', OK, '<:MAIS:1531358597009637546>'), btn(`loja:cdel:${pid}`, 'Deletar cupom', NO, '<:lixeiraxmark:1545530370001469560>')),
    row(btn(`loja:prod:${pid}`, 'Voltar', S, '<:play:1537899434787078286>')),
  ];
};

const descVar = (v) => `${money(v.valor)}${v.estoqueOn ? (v.estoque.length ? ` · ${v.estoque.length} em estoque` : ' · Esgotado') : ''}`;
function anuncioComps(g, pid) {
  const p = g.produtos[pid];
  const c = new ContainerBuilder().setAccentColor(p.cor ? hex(p.cor) : g.cor);
  if (p.banner) c.addMediaGalleryComponents(gallery(p.banner));
  if (p.mini) c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(`## ${p.titulo}`), text(p.desc)).setThumbnailAccessory(new ThumbnailBuilder().setURL(p.mini)));
  else c.addTextDisplayComponents(text(`## ${p.titulo}`), text(p.desc));
  c.addSeparatorComponents(sep());
  const vs = Object.entries(p.variantes);
  if (vs.length) c.addActionRowComponents(menu(`loja:buy:${pid}`, p.botao || 'Selecione uma opção para comprar', vs.slice(0, 25).map(([id, v]) => [id, v.titulo, descVar(v), v.emoji])));
  else c.addTextDisplayComponents(text('*Sem variantes disponíveis no momento.*'));
  if (p.rodape) c.addTextDisplayComponents(text(`-# ${p.rodape}`));
  return [c];
}

async function postar(guild, pid, canalId) {
  const g = db.G(guild.id), p = g.produtos[pid];
  const ch = await guild.channels.fetch(canalId).catch(() => null);
  if (!ch?.isTextBased()) return null;
  const msg = await ch.send({ components: anuncioComps(g, pid), flags: V2 });
  p.anuncio = { canal: ch.id, msg: msg.id }; db.save();
  return msg;
}
async function atualizar(guild, pid) {
  const g = db.G(guild.id), p = g.produtos[pid];
  if (!p?.anuncio) return false;
  const ch = await guild.channels.fetch(p.anuncio.canal).catch(() => null);
  const m = await ch?.messages.fetch(p.anuncio.msg).catch(() => null);
  if (!m) return false;
  await m.edit({ components: anuncioComps(g, pid), flags: V2 });
  return true;
}
async function repostar(guild, pid) {
  const g = db.G(guild.id), p = g.produtos[pid];
  if (!p?.anuncio) return false;
  const ch = await guild.channels.fetch(p.anuncio.canal).catch(() => null);
  if (!ch) return false;
  const velho = await ch.messages.fetch(p.anuncio.msg).catch(() => null);
  await velho?.delete().catch(() => {});
  return !!(await postar(guild, pid, ch.id));
}

async function entregar(guild, ch, t) {
  const g = db.G(guild.id), p = g.produtos[t.pid], v = p?.variantes[t.vid];
  if (!v) return;
  t.pago = true;
  const member = await guild.members.fetch(t.user).catch(() => null);
  if (v.cargoCompra && member) await member.roles.add(v.cargoCompra).catch(() => {});
  const itens = v.estoqueOn && v.estoque.length ? [v.estoque.shift()] : [];
  g.vendas.total += t.valor; g.vendas.qtd++;
  const rc = (g.rankClientes[t.user] ||= { qtd: 0, total: 0 }); rc.qtd++; rc.total += t.valor;
  const rp = (g.rankProdutos[t.pid] ||= { qtd: 0, total: 0 }); rp.qtd++; rp.total += t.valor;
  g.pedidos.push({ id: uid(), user: t.user, produto: `${p.titulo} — ${v.titulo}`, conteudo: (itens || []).join('\n'), valor: t.valor, ts: Date.now(), por: 'auto' });
  // condecorações
  if (g.condecoracoes?.length) {
    const member = await guild.members.fetch(t.user).catch(() => null);
    if (member) {
      for (const c of g.condecoracoes) {
        if (rc.total >= c.min && !member.roles.cache.has(c.cargo)) await member.roles.add(c.cargo).catch(() => {});
      }
    }
  }
  db.save();
  const corpo = itens.length ? `**Seu produto:**\n\`\`\`\n${itens.join('\n')}\n\`\`\`` : 'A equipe fará a entrega em instantes.';
  await ch.send({ components: [box(g.cor, '### <:checkverde:1564732303345852426> Pagamento aprovado', g.pos.msg, corpo, footer()), row(btn('tk:fechar', 'Fechar Ticket', S, '<:wrong:1564732293812330678>'))], flags: V2 });
  if (g.vendaDM && itens.length) member?.send(`<:checkverde:1564732303345852426> Compra aprovada em **${guild.name}** — ${p.titulo} (${v.titulo})\n\`\`\`\n${itens.join('\n')}\n\`\`\``).catch(() => {});
  const info = `**Produto:** ${p.titulo} — ${v.titulo}\n**Valor:** ${money(t.valor)}\n**Cliente:** <@${t.user}>`;
  logTo(guild, 'vendas', [box(g.cor, '### <:saco:1416639744191762535> Nova venda', info, `**Total vendido:** ${money(g.vendas.total)} (${g.vendas.qtd} vendas)`)]);
  logTo(guild, 'entregas', [box(g.cor, '### <:caixa:1548357890233081937> Entrega realizada', info, itens.length ? 'Entrega automática (estoque).' : 'Entrega manual pela equipe.')]);
}

const campoCargo = (i, id) => { const v = i.fields.getTextInputValue(id).trim(); return v && i.guild.roles.cache.has(v) ? v : ''; };
const modalVar = (pid, vid, v = {}) => modal(`loja:m_var:${pid}:${vid}`, vid === 'new' ? 'Criar Variante' : 'Editar Variante', [
  ['titulo', 'Título da Variante', { value: v.titulo, max: 80 }], ['valor', 'Valor da Variante', { value: v.valor, ph: 'Ex: 2,90 - 1.500,90' }],
  ['emoji', 'Emoji da Variante (Opcional)', { req: false, value: v.emoji, ph: 'Insira um emoji válido' }],
  ['cargoNec', 'Cargo Necessário (Opcional)', { req: false, value: v.cargoNec, ph: 'Insira o ID do cargo' }],
  ['cargoCompra', 'Cargo ao Comprar (Opcional)', { req: false, value: v.cargoCompra, ph: 'Cargo dado ao cliente ao comprar' }]]);
const modalProd = (p = {}, id = 'm_novo') => modal(`loja:${id}`, id === 'm_novo' ? 'Criar Produto' : 'Editar Produto', [
  ['titulo', 'Título do Produto', { value: p.titulo, max: 100 }], ['desc', 'Descrição do Produto', { long: true, value: p.desc, max: 3000 }],
  ['banner', id === 'm_novo' ? 'Banner de exibição' : 'Banner de exibição (vazio = remover)', { req: false, value: p.banner, ph: 'Insira uma URL válida da sua imagem..' }],
  ['mini', id === 'm_novo' ? 'Miniatura de exibição' : 'Miniatura de exibição (vazio = remover)', { req: false, value: p.mini, ph: 'Insira uma URL válida da sua imagem..' }],
  ['cor', 'Cor do produto (Opcional)', { req: false, value: p.cor, ph: 'Hexadecimal, Ex: #2b2d31 — vazio usa a cor padrão' }]]);
const lerProd = (i) => { const f = (k) => i.fields.getTextInputValue(k).trim(); return { titulo: f('titulo'), desc: f('desc'), banner: /^https?:\/\//.test(f('banner')) ? f('banner') : '', mini: /^https?:\/\//.test(f('mini')) ? f('mini') : '', cor: hex(f('cor')) ? f('cor') : '' }; };

async function lojaHandle(i, a, r) {
  const g = db.G(i.guildId), pid = r[0], p = g.produtos[pid];
  const preciso = ['edit', 'cup', 'cnovo', 'cdel', 'vnova', 'vcfg', 'vdel', 'postar', 'atualizar', 'anuncio', 'prod', 'postch'];
  if (preciso.includes(a) && !p) return note(i, '<:wrong:1564732293812330678> Esse produto não existe mais.');

  switch (a) {
    case 'home': return show(i, lojaHome());
    case 'pers': return show(i, lojaPers(g));
    case 'logo': return i.showModal(modal('loja:m_logo', 'Logo QrCode', [['url', 'URL da logo (.png/.jpg)', { value: g.pos.qrLogo }]]));
    case 'm_logo': g.pos.qrLogo = i.fields.getTextInputValue('url'); db.save(); return show(i, lojaPers(g));
    case 'cor': return i.showModal(modal('loja:m_cor', 'Editar Cores Qrcode', [['c1', 'Cor Primária', { ph: 'Insira um código HEX Colour "#ffffff"' }], ['c2', 'Cor Secundária', { ph: 'Insira um código HEX Colour "#ffffff"' }]]));
    case 'm_cor': {
      const c1 = i.fields.getTextInputValue('c1'), c2 = i.fields.getTextInputValue('c2');
      if (hex(c1) === null || hex(c2) === null) return note(i, '<:wrong:1564732293812330678> Use cores HEX válidas, ex: #2b2d31.');
      g.pos.qrCor1 = c1.startsWith('#') ? c1 : `#${c1}`; g.pos.qrCor2 = c2.startsWith('#') ? c2 : `#${c2}`; db.save(); return show(i, lojaPers(g));
    }
    case 'pos': return i.showModal(modal('loja:m_pos', 'Mensagem Pós Venda', [['msg', 'Mensagem enviada após a compra', { long: true, value: g.pos.msg, max: 1000 }]]));
    case 'm_pos': g.pos.msg = i.fields.getTextInputValue('msg'); db.save(); return show(i, lojaPers(g));
    case 'react': g.pos.autoReact = !g.pos.autoReact; db.save(); return show(i, lojaPers(g));

    case 'novo': return i.showModal(modalProd());
    case 'm_novo': { const id = uid(); g.produtos[id] = { ...lerProd(i), variantes: {}, anuncio: null, botao: '', rodape: '' }; db.save(); return show(i, prodScreen(g, id)); }
    case 'edit': return i.showModal(modalProd(p, `m_edit:${pid}`));
    case 'm_edit': Object.assign(p, lerProd(i)); db.save(); return show(i, prodScreen(g, pid));
    case 'prods': {
      const ps = Object.entries(g.produtos);
      if (!ps.length) return note(i, '<:alert:1475507830932115486> Nenhum produto criado ainda. Use **Criar Produto**.');
      return show(i, [text('Escolha o produto que deseja gerenciar.'), menu('loja:pick', 'Produto', ps.slice(0, 25).map(([id, x]) => [id, x.titulo, `${Object.keys(x.variantes).length} variante(s)`])), row(btn('loja:home', 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'pick': return show(i, prodScreen(g, i.values[0]));
    case 'prod': return show(i, prodScreen(g, pid));
    case 'excluir': {
      const ps = Object.entries(g.produtos);
      if (!ps.length) return note(i, '<:alert:1475507830932115486> Nenhum produto para excluir.');
      return show(i, [text('Escolha os produtos que deseja **excluir**.'), menu('loja:xdel', 'Produtos', ps.slice(0, 25).map(([id, x]) => [id, x.titulo]), { min: 1, max: Math.min(25, ps.length) }), row(btn('loja:home', 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'xdel': i.values.forEach((id) => delete g.produtos[id]); Object.entries(g.cupons).forEach(([k, c]) => { if (!g.produtos[c.produto]) delete g.cupons[k]; }); db.save(); return show(i, lojaHome());
    case 'perm': return show(i, [text('@ **Permissões dos produtos**\nEscolha a pessoa pra definir o que ela pode fazer. Sem liberação, quem tem o cargo de administrador só consegue editar produtos.'), userSel('loja:permsel', 'Escolha a pessoa'), row(btn('loja:home', 'Voltar', S, '<:play:1537899434787078286>'))]);
    case 'permsel': g.permProdutos.users = [...i.users.keys()]; db.save(); return show(i, lojaHome());

    case 'cup': return show(i, cupomScreen(g, pid, `<@${i.user.id}>`));
    case 'cnovo': return i.showModal(modal(`loja:m_cnovo:${pid}`, 'Criar cupom', [['codigo', 'Código do cupom', { max: 20 }], ['pct', 'Desconto (%)', { ph: 'Ex: 10', max: 3 }], ['max', 'Limite de usos (0 = ilimitado)', { req: false, ph: '0', max: 6 }]]));
    case 'm_cnovo': {
      const codigo = i.fields.getTextInputValue('codigo').trim().toUpperCase().replace(/\s/g, '');
      const pct = Math.min(100, Math.max(1, parseInt(i.fields.getTextInputValue('pct')) || 0));
      if (!codigo || !pct) return note(i, '<:wrong:1564732293812330678> Código ou desconto inválido.');
      g.cupons[`${pid}:${codigo}`] = { codigo, pct, max: parseInt(i.fields.getTextInputValue('max')) || 0, usados: 0, produto: pid }; db.save();
      return show(i, cupomScreen(g, pid, `<@${i.user.id}>`));
    }
    case 'cdel': {
      const cs = Object.entries(g.cupons).filter(([, c]) => c.produto === pid);
      if (!cs.length) return note(i, '<:alert:1475507830932115486> Nenhum cupom para deletar.');
      return show(i, [text('Escolha o cupom para deletar.'), menu(`loja:cdelsel:${pid}`, 'Cupom', cs.map(([k, c]) => [k, c.codigo, `${c.pct}%`])), row(btn(`loja:cup:${pid}`, 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'cdelsel': delete g.cupons[i.values[0]]; db.save(); return show(i, cupomScreen(g, pid, `<@${i.user.id}>`));

    case 'vnova': return i.showModal(modalVar(pid, 'new'));
    case 'm_var': {
      const vid = r[1] === 'new' ? uid() : r[1];
      const valor = parseValor(i.fields.getTextInputValue('valor'));
      if (valor === null) return note(i, '<:wrong:1564732293812330678> Valor inválido. Use algo como 2,90.');
      const antigo = p.variantes[vid] || { estoque: [], estoqueOn: false };
      p.variantes[vid] = { ...antigo, titulo: i.fields.getTextInputValue('titulo'), valor, emoji: validEmoji(i.fields.getTextInputValue('emoji')), cargoNec: campoCargo(i, 'cargoNec'), cargoCompra: campoCargo(i, 'cargoCompra') };
      db.save(); return show(i, prodScreen(g, pid));
    }
    case 'vcfg': {
      const vs = Object.entries(p.variantes);
      if (!vs.length) return note(i, '<:alert:1475507830932115486> Esse produto ainda não tem variantes.');
      return show(i, [text('Escolha a variante para configurar.'), menu(`loja:vpick:${pid}`, 'Variante', vs.map(([id, v]) => [id, v.titulo, descVar(v), v.emoji])), row(btn(`loja:prod:${pid}`, 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'vpick': {
      const vid = i.values[0], v = p.variantes[vid];
      return show(i, [box(g.cor, `### ${v.titulo}`, `**Valor:** ${money(v.valor)}\n**Cargo necessário:** ${v.cargoNec ? `<@&${v.cargoNec}>` : '—'}\n**Cargo ao comprar:** ${v.cargoCompra ? `<@&${v.cargoCompra}>` : '—'}\n**Estoque:** ${v.estoqueOn ? `${v.estoque.length} item(ns)` : 'sem controle (entrega manual)'}`),
        row(btn(`loja:vedit:${pid}:${vid}`, 'Editar', P, '<:config:1564719052042014790>'), btn(`loja:vest:${pid}:${vid}`, 'Estoque', S, '<:caixa:1548357890233081937>'), btn(`loja:vcfg:${pid}`, 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'vedit': return i.showModal(modalVar(pid, r[1], p.variantes[r[1]]));
    case 'vest': return i.showModal(modal(`loja:m_est:${pid}:${r[1]}`, 'Estoque da variante', [['itens', 'Um item por linha (vazio = sem controle)', { long: true, req: false, value: (p.variantes[r[1]].estoque || []).join('\n'), max: 4000 }]]));
    case 'm_est': {
      const v = p.variantes[r[1]], linhas = i.fields.getTextInputValue('itens').split('\n').map((x) => x.trim()).filter(Boolean);
      v.estoque = linhas; v.estoqueOn = linhas.length > 0; db.save(); return show(i, prodScreen(g, pid));
    }
    case 'vdel': {
      const vs = Object.entries(p.variantes);
      if (!vs.length) return note(i, '<:alert:1475507830932115486> Nenhuma variante para deletar.');
      return show(i, [text('Escolha as variantes que deseja **deletar**.'), menu(`loja:vdelsel:${pid}`, 'Variantes', vs.map(([id, v]) => [id, v.titulo]), { min: 1, max: vs.length }), row(btn(`loja:prod:${pid}`, 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'vdelsel': i.values.forEach((id) => delete p.variantes[id]); db.save(); return show(i, prodScreen(g, pid));

    case 'anuncio': { const k = i.values[0]; return i.showModal(modal(`loja:m_an:${pid}:${k}`, k === 'botao' ? 'Texto do menu de compra' : 'Rodapé do anúncio', [['v', 'Texto', { value: p[k], max: 100, req: false }]])); }
    case 'm_an': p[r[1]] = i.fields.getTextInputValue('v'); db.save(); return show(i, prodScreen(g, pid));
    case 'postar': return reply(i, [text('Clique e selecione o canal do anúncio'), chanSel(`loja:postch:${pid}`, 'Buscar canal')]);
    case 'postch': {
      if (!Object.keys(p.variantes).length) return i.update({ components: [text('<:alert:1475507830932115486> Crie ao menos uma variante antes de postar.')], flags: V2 });
      const msg = await postar(i.guild, pid, i.channels.first().id);
      return i.update({ components: msg ? [text('<:checkverde:1564732303345852426> Anúncio postado.'), row(link(msg.url, 'Ver anúncio'))] : [text('<:wrong:1564732293812330678> Não consegui postar nesse canal.')], flags: V2 });
    }
    case 'atualizar': return note(i, (await atualizar(i.guild, pid)) ? '<:checkverde:1564732303345852426> Anúncio atualizado.' : '<:alert:1475507830932115486> O anúncio não foi postado para atualizar.');

    case 'buy': {
      const v = p?.variantes[i.values[0]];
      if (!p || !v) return note(i, '<:wrong:1564732293812330678> Essa opção não está mais disponível.');
      if (!g.pay.ativo) return note(i, '<:alert:1475507830932115486> As vendas estão pausadas no momento.');
      if (g.fe.auth.exigir && !g.fe.auth.verificados.includes(i.user.id)) return note(i, g.fe.auth.bloqueio);
      if (v.cargoNec && !i.member.roles.cache.has(v.cargoNec)) return note(i, `<:wrong:1564732293812330678> Você precisa do cargo <@&${v.cargoNec}> para comprar isto.`);
      if (v.estoqueOn && !v.estoque.length) return note(i, '<:wrong:1564732293812330678> Produto esgotado.');
      return abrirCompra(i, pid, i.values[0]);
    }
    case 'cupom': return i.showModal(modal('loja:m_cupom', 'Usar cupom', [['codigo', 'Código do cupom', { max: 20 }]]));
    case 'm_cupom': {
      const t = g.tk.abertos[i.channelId];
      if (!t || t.tipo !== 'compra' || t.pago) return note(i, '<:alert:1475507830932115486> Não há pedido em aberto aqui.');
      const c = g.cupons[`${t.pid}:${i.fields.getTextInputValue('codigo').trim().toUpperCase()}`];
      if (!c || (c.max && c.usados >= c.max)) return note(i, '<:wrong:1564732293812330678> Cupom inválido ou esgotado.');
      if (t.cupom) return note(i, '<:alert:1475507830932115486> Já existe um cupom aplicado.');
      const base = g.produtos[t.pid].variantes[t.vid].valor;
      t.cupom = c.codigo; t.valor = Math.round(base * (100 - c.pct)) / 100; c.usados++; db.save();
      return i.reply({ components: [text(`<:present:1433169561615863879> Cupom **${c.codigo}** aplicado (${c.pct}%). Novo valor: **${money(t.valor)}**`)], flags: V2 });
    }
  }
}

// ============================================================
// TICKETS
// ============================================================
const CFG_OPS = [
  ['criar', 'Criar função', 'Adiciona uma opção nova no menu que o cliente vê', '<:MAIS:1531358597009637546>'],
  ['gerenciar', 'Gerenciar funções', 'Edita título, descrição ou emoji de uma função', '<:configbot:1540717796332273736>'],
  ['deletar', 'Deletar função', 'Remove uma ou mais funções do painel', '<:lixeiraxmark:1545530370001469560>'],
  ['customizar', 'Customizar painel', 'Título, descrição, banner e cor do painel', '<:config:1564719052042014790>'],
  ['texto', 'Texto do ticket', 'Mensagem que aparece dentro do ticket aberto', '<:livroabertocapa:1545640537657311302>'],
  ['limites', 'Limites de sobrecarga', 'Quantos tickets mudam o aviso de lotação', '<:10845currency:1465867526985617463>'],
  ['horario', 'Abrir ou fechar atendimento', 'Bloqueia tickets novos até um horário', '<:clock:1555260447828213842>'],
  ['fechar_todos', 'Fechar todos os tickets', 'Encerra todos os tickets abertos de uma vez', '<:wrong:1564732293812330678>'],
];
const TOOLS = [
  ['assumir', 'Assumir ticket', 'Você passa a atender este ticket', '<:checkverde:1564732303345852426>'],
  ['notificar', 'Notificar usuário', 'Avisa o usuário por DM para voltar ao ticket', '<:SvSino:1185683536670371850>'],
  ['resolvido', 'Ticket como resolvido', 'Marca como resolvido e renomeia o canal', '<:checkverde:1564732303345852426>'],
  ['prioridade', 'Definir prioridade', 'Baixa, normal, alta ou urgente', '<:rocket:1564719069049917530>'],
  ['renomear', 'Renomear ticket', 'Altera o nome deste atendimento', '<:livroabertocapa:1545640537657311302>'],
  ['add', 'Adicionar membro', 'Adiciona alguém a este ticket', '<:MAIS:1531358597009637546>'],
  ['rem', 'Remover membro', 'Remove alguém deste ticket', '<:menos:1548362643889463427>'],
  ['invalido', 'Invalidar valor do ticket', 'Este ticket não gera pagamento', '<:negativo:1456887407499808848>'],
  ['fechar', 'Fechar ticket', 'Encerra e apaga o atendimento', '<:wrong:1564732293812330678>'],
];
const PERM_USER = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const carga = (g) => {
  const n = Object.keys(g.tk.abertos).length;
  const pct = Math.min(100, Math.round((n / Math.max(1, g.tk.limite)) * 100));
  const nivel = pct < 40 ? 'baixa' : pct < 70 ? 'média' : 'alta';
  const b = Math.round(pct / 10);
  const msg = pct < 40 ? 'Poucos atendimentos no momento. O retorno costuma ser rápido.' : pct < 70 ? 'Movimento moderado. O retorno pode levar um pouco mais.' : 'Muitos atendimentos abertos. O retorno pode demorar.';
  return { n, pct, alta: pct >= 70, txt: `\`${'█'.repeat(b)}${'░'.repeat(10 - b)}\` **${pct}%** · Sobrecarga ${nivel}\n${msg}` };
};
const aberto = (t) => { if (!t.aberto && t.ateTs && Date.now() > t.ateTs) { t.aberto = true; t.ateTs = 0; } return t.aberto; };

function painelCfg(g) {
  const t = g.tk;
  const fs = Object.values(t.funcoes);
  const lista = fs.length ? fs.map((f) => `**${f.titulo}**\n**Pré descrição:** \`${f.desc || '—'}\`\n**Emoji:** ${f.emoji || '—'}`).join('\n\n') : '*Nenhuma função criada ainda.*';
  return [
    box(t.painel.cor ? hex(t.painel.cor) : g.cor, `### ${t.painel.titulo}`, t.painel.desc, lista, footer()),
    menu('tk:cfg', 'Configurar o painel (escolha uma opção)', CFG_OPS),
    row(btn('tk:enviar', 'Enviar Painel', S, '<:mail2:1563253223190438000>'), btn('tk:atualizar', 'Atualizar Painel', S, '<a:greenfallens:1540170448392822891>')),
    row(btn('tk:tog:sob', `Aviso de sobrecarga: ${t.sobrecarga ? 'Ligado' : 'Desligado'}`, t.sobrecarga ? OK : S, '<:ba_wifi:1564372991557640212>'),
      btn('tk:tog:ban', `Banner no ticket: ${t.bannerTicket ? 'Ligado' : 'Desligado'}`, t.bannerTicket ? OK : S, t.bannerTicket ? '<:checkverde:1564732303345852426>' : '<:wrong:1564732293812330678>')),
    row(btn('tk:ajuda', 'Como usar', S, '<a:white_exclamation:1559989941029830808>')),
    row(btn('hub:main', 'Voltar', S, '<:play:1537899434787078286>')),
  ];
}

function painelPublico(g) {
  const t = g.tk;
  const c = new ContainerBuilder().setAccentColor(t.painel.cor ? hex(t.painel.cor) : g.cor);
  if (t.painel.banner) c.addMediaGalleryComponents(gallery(t.painel.banner));
  c.addTextDisplayComponents(text(`## ${t.painel.titulo}`), text(t.painel.desc)).addSeparatorComponents(sep());
  const bs = Object.entries(t.funcoes).map(([id, f]) => btn(`tk:open:${id}`, f.titulo.slice(0, 80), S, f.emoji));
  for (let k = 0; k < bs.length; k += 5) c.addActionRowComponents(row(...bs.slice(k, k + 5)));
  c.addTextDisplayComponents(text(footer()));
  return [c];
}

async function criarCanal(i, tipo, nomeBase) {
  const g = db.G(i.guildId);
  const ch = await i.guild.channels.create({
    name: `${tipo === 'compra' ? '<:Snow_Carrinho:1522716182459842650>' : '<:mail2:1563253223190438000>'}・${nomeBase}`.slice(0, 90), type: ChannelType.GuildText, parent: i.channel?.parentId ?? null,
    topic: `Ticket de ${i.user.tag} • ${i.user.id}`,
    permissionOverwrites: [
      { id: i.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: i.user.id, allow: PERM_USER },
      { id: i.client.user.id, allow: [...PERM_USER, PermissionFlagsBits.ManageChannels] },
      ...g.cargosAdmin.map((r) => ({ id: r, allow: PERM_USER })),
    ],
  });
  return ch;
}
const staffRow = () => row(btn('tk:staff', 'Painel Staff', S, '<:tools:1555260330131587094>'), btn('tk:assumir', 'Assumir Ticket', S, '<:checkverde:1564732303345852426>'), btn('tk:renomear', 'Renomear Ticket', S, '<:livroabertocapa:1545640537657311302>'), btn('tk:fechar', 'Fechar Ticket', S, '<:wrong:1564732293812330678>'));
const irParaTicket = (i, ch) => [text('<:checkverde:1564732303345852426> Ticket criado com sucesso!'), row(link(`https://discord.com/channels/${i.guildId}/${ch.id}`, 'Ir para o ticket'))];

async function abrir(i, fid, confirmado) {
  const g = db.G(i.guildId), t = g.tk, f = t.funcoes[fid];
  if (!f) return note(i, '<:wrong:1564732293812330678> Essa função não existe mais.');
  if (!aberto(t)) return note(i, `<:lock:1563238033418096802> O atendimento está fechado no momento.${t.ateTs ? ` Volta <t:${Math.floor(t.ateTs / 1000)}:R>.` : ''}`);
  const ja = Object.entries(t.abertos).find(([, v]) => v.user === i.user.id && v.tipo === 'suporte');
  if (ja) return note(i, `<:alert:1475507830932115486> Você já tem um ticket aberto: <#${ja[0]}>`);
  const cg = carga(g);
  if (!confirmado && t.sobrecarga && cg.alta) {
    return i.reply({ components: [box(g.cor, `${cg.txt}`, '**Antes de abrir um ticket...**\nConfira os termos da loja e as informações do produto: geralmente já trazem tudo o que você precisa saber. Se ainda ficou com dúvida, é só confirmar abaixo que a equipe te atende.'),
      row(btn(`tk:openok:${fid}`, 'Abrir ticket mesmo assim', OK, '<:checkverde:1564732303345852426>'), btn('tk:openno', 'Cancelar', S, '<:wrong:1564732293812330678>'))], flags: EPH | V2 });
  }
  const ch = await criarCanal(i, 'suporte', i.user.username);
  t.abertos[ch.id] = { user: i.user.id, tipo: 'suporte', func: fid, staff: null, prioridade: 'normal', ts: Date.now() };
  db.save();
  const corpo = box(g.cor, cg.txt, t.texto.replaceAll('{usuario}', `<@${i.user.id}>`), `**Função:** ${f.titulo}`, footer());
  if (t.bannerTicket && t.painel.banner) corpo.addMediaGalleryComponents(gallery(t.painel.banner));
  await ch.send({ components: [corpo, staffRow()], flags: V2 });
  logTo(i.guild, 'tickets', [box(g.cor, '### <:ticket:1531406808730702047> Ticket aberto', `**Usuário:** <@${i.user.id}>\n**Canal:** <#${ch.id}>\n**Função:** ${f.titulo}`)]);
  const out = irParaTicket(i, ch);
  return (confirmado ? i.update({ components: out, flags: V2 }) : reply(i, out));
}

async function abrirCompra(i, pid, vid) {
  const g = db.G(i.guildId), p = g.produtos[pid], v = p.variantes[vid];
  const ja = Object.entries(g.tk.abertos).find(([, x]) => x.user === i.user.id && x.tipo === 'compra' && !x.pago);
  if (ja) return note(i, `<:alert:1475507830932115486> Você já tem um pedido em aberto: <#${ja[0]}>`);
  const ch = await criarCanal(i, 'compra', i.user.username);
  const ticket = { user: i.user.id, tipo: 'compra', staff: null, prioridade: 'normal', ts: Date.now(), pid, vid, valor: v.valor, cupom: null, pago: false };
  g.tk.abertos[ch.id] = ticket; db.save();
  await ch.send({ components: [box(g.cor, `### <:Snow_Carrinho:1522716182459842650> Pedido — ${p.titulo}`, `<@${i.user.id}>, seu pedido foi aberto.\n**Variante:** ${v.titulo}\n**Valor:** ${money(v.valor)}`, footer()), staffRow()], flags: V2 });
  await payOferta(ch, g, ticket);
  return reply(i, irParaTicket(i, ch));
}

async function transcript(ch) {
  const all = [];
  let before;
  for (let k = 0; k < 5; k++) {
    const b = await ch.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!b?.size) break;
    all.push(...b.values()); before = b.last().id;
  }
  all.reverse();
  const linhas = all.map((m) => {
    const anex = [...m.attachments.values()].map((a) => `<div><a href="${esc(a.url)}">${esc(a.name)}</a></div>`).join('');
    const corpo = m.content || m.components?.map((c) => c.components?.map?.((x) => x.content || '').join(' ')).join(' ') || '';
    return `<div class="m"><b>${esc(m.author.tag)}</b> <small>${m.createdAt.toLocaleString('pt-BR')}</small><div>${esc(corpo)}</div>${anex}</div>`;
  }).join('');
  return Buffer.from(`<!doctype html><meta charset="utf-8"><title>${esc(ch.name)}</title><style>body{background:#1e1f22;color:#dbdee1;font:14px sans-serif;padding:16px}.m{margin:10px 0}small{color:#949ba4}</style><h2>${esc(ch.name)}</h2>${linhas}`);
}

async function fechar(ch, quem) {
  const g = db.G(ch.guildId), t = g.tk.abertos[ch.id];
  if (!t) return;
  const buf = await transcript(ch);
  const nome = `transcript-${ch.id}.html`;
  const logId = g.logs.tickets;
  const logCh = logId && ch.guild.channels.cache.get(logId);
  await logTo(ch.guild, 'tickets', [box(g.cor, '### <:lock:1563238033418096802> Ticket fechado', `**Canal:** ${ch.name}\n**Usuário:** <@${t.user}>\n**Fechado por:** <@${quem}>`)]);
  if (logCh?.isTextBased()) await logCh.send({ files: [new AttachmentBuilder(buf, { name: nome })] }).catch(() => {});
  const u = await ch.client.users.fetch(t.user).catch(() => null);
  await u?.send({ content: `<:checkverde:1564732303345852426> Seu atendimento em **${ch.guild.name}** foi finalizado. O histórico segue em anexo.`, files: [new AttachmentBuilder(buf, { name: nome })] }).catch(() => {});
  delete g.tk.abertos[ch.id]; db.save();
  await ch.delete().catch(() => {});
}

const tkPublico = ['open', 'openok', 'openno', 'fechar', 'fecharok'];

async function tkHandle(i, a, r) {
  const g = db.G(i.guildId), t = g.tk;
  const tk = t.abertos[i.channelId];
  switch (a) {
    case 'painel': return show(i, painelCfg(g));
    case 'ajuda': return reply(i, [box(g.cor, '### Como montar o painel de atendimento',
      '**1. Crie as funções**\nMenu *Configurar* → *Criar função*. Cada função vira uma opção para o cliente.',
      '**2. Deixe com a sua cara**\n*Customizar painel*: título, descrição, banner e cor.',
      '**3. Envie o painel**\nClique em *Enviar Painel* e escolha o canal.',
      '**4. Mudou algo depois?**\n*Atualizar Painel* para refletir na mensagem já enviada.',
      '**Extras**\n• *Texto do ticket*: use `{usuario}` para mencionar o cliente.\n• *Limites de sobrecarga* e *Banner no ticket*: ligam e desligam com 1 clique.\n• *Abrir ou fechar atendimento*: bloqueia tickets novos até um horário.')]);
    case 'tog': if (r[0] === 'sob') t.sobrecarga = !t.sobrecarga; else t.bannerTicket = !t.bannerTicket; db.save(); return show(i, painelCfg(g));

    case 'cfg': {
      const v = i.values[0];
      if (v === 'criar') return i.showModal(modal('tk:m_func:new', 'Adicionar Função', [['titulo', 'Título da Função', { max: 80 }], ['desc', 'Descrição da Função', { long: true, req: false, max: 100 }], ['emoji', 'Emoji da Função', { req: false, ph: 'Ex: <:sadeon:1233241784129380...> ou <:ticket:1531406808730702047>' }]]));
      if (v === 'gerenciar' || v === 'deletar') {
        const fs = Object.entries(t.funcoes);
        if (!fs.length) return note(i, '<:alert:1475507830932115486> Crie ao menos uma função primeiro.');
        const ops = fs.map(([id, f]) => [id, f.titulo, f.desc, f.emoji]);
        return show(i, [text(v === 'gerenciar' ? 'Escolha a função para editar.' : 'Escolha as funções para remover.'),
          v === 'gerenciar' ? menu('tk:fger', 'Função', ops) : menu('tk:fdel', 'Funções', ops, { min: 1, max: ops.length }), row(btn('tk:painel', 'Voltar', S, '<:play:1537899434787078286>'))]);
      }
      if (v === 'customizar') return i.showModal(modal('tk:m_pn', 'Customizar painel', [['titulo', 'Título', { value: t.painel.titulo, max: 80 }], ['desc', 'Descrição', { long: true, value: t.painel.desc, max: 1000 }], ['banner', 'Banner (URL)', { req: false, value: t.painel.banner }], ['cor', 'Cor (hex)', { req: false, value: t.painel.cor, ph: '#2b2d31' }]]));
      if (v === 'texto') return i.showModal(modal('tk:m_tx', 'Texto do ticket', [['texto', 'Mensagem (use {usuario})', { long: true, value: t.texto, max: 1500 }]]));
      if (v === 'limites') return i.showModal(modal('tk:m_lim', 'Limites de sobrecarga', [['n', 'Tickets abertos = 100% de lotação', { value: String(t.limite), max: 3 }]]));
      if (v === 'horario') return i.showModal(modal('tk:m_hr', 'Abrir ou fechar atendimento', [['h', 'Fechar por quantas horas? (0 = abrir agora)', { value: '0', max: 3 }]]));
      if (v === 'fechar_todos') return reply(i, [text(`<:alert:1475507830932115486> Isso vai encerrar **${Object.keys(t.abertos).length}** ticket(s) aberto(s).`), row(btn('tk:ftodos', 'Confirmar', NO, '<:wrong:1564732293812330678>'))]);
      return;
    }
    case 'm_func': {
      const f = { titulo: i.fields.getTextInputValue('titulo'), desc: i.fields.getTextInputValue('desc'), emoji: validEmoji(i.fields.getTextInputValue('emoji')) };
      t.funcoes[r[0] === 'new' ? uid() : r[0]] = f; db.save(); return show(i, painelCfg(g));
    }
    case 'fger': { const f = t.funcoes[i.values[0]]; return i.showModal(modal(`tk:m_func:${i.values[0]}`, 'Editar Função', [['titulo', 'Título da Função', { value: f.titulo, max: 80 }], ['desc', 'Descrição da Função', { long: true, req: false, value: f.desc, max: 100 }], ['emoji', 'Emoji da Função', { req: false, value: f.emoji }]])); }
    case 'fdel': i.values.forEach((id) => delete t.funcoes[id]); db.save(); return show(i, painelCfg(g));
    case 'm_pn': {
      const corVal = i.fields.getTextInputValue('cor');
      t.painel = { titulo: i.fields.getTextInputValue('titulo'), desc: i.fields.getTextInputValue('desc'), banner: i.fields.getTextInputValue('banner'), cor: hex(corVal) ? corVal : '' };
      db.save(); return show(i, painelCfg(g));
    }
    case 'm_tx': t.texto = i.fields.getTextInputValue('texto'); db.save(); return show(i, painelCfg(g));
    case 'm_lim': t.limite = Math.max(1, parseInt(i.fields.getTextInputValue('n')) || 5); db.save(); return show(i, painelCfg(g));
    case 'm_hr': {
      const h = parseFloat(i.fields.getTextInputValue('h').replace(',', '.')) || 0;
      t.aberto = h <= 0; t.ateTs = h > 0 ? Date.now() + h * 3600000 : 0; db.save();
      return note(i, t.aberto ? '<:checkverde:1564732303345852426> Atendimento aberto.' : `<:lock:1563238033418096802> Atendimento fechado até <t:${Math.floor(t.ateTs / 1000)}:f>.`);
    }
    case 'ftodos': {
      const ids = Object.keys(t.abertos); await i.update({ components: [text(`<:clock:1564732322765607093> Encerrando ${ids.length} ticket(s)...`)], flags: V2 });
      for (const id of ids) { const ch = i.guild.channels.cache.get(id); if (ch) await fechar(ch, i.user.id); else delete t.abertos[id]; }
      return i.editReply({ components: [text('<:checkverde:1564732303345852426> Tickets encerrados.')], flags: V2 });
    }

    case 'enviar': {
      if (!Object.keys(t.funcoes).length) return note(i, '<:alert:1475507830932115486> É necessário ao menos uma função para enviar o painel de atendimento.');
      return reply(i, [text('Clique e selecione o canal'), chanSel('tk:enviar_ch', 'Buscar canal')]);
    }
    case 'enviar_ch': {
      const ch = i.channels.first();
      const msg = await ch.send({ components: painelPublico(g), flags: V2 });
      t.painelMsg = { canal: ch.id, msg: msg.id }; db.save();
      return i.update({ components: [text('<:checkverde:1564732303345852426> Painel enviado com sucesso.'), row(link(msg.url, 'Ver painel'))], flags: V2 });
    }
    case 'atualizar': {
      if (!t.painelMsg) return note(i, '<:alert:1475507830932115486> O painel ainda não foi enviado.');
      const ch = await i.guild.channels.fetch(t.painelMsg.canal).catch(() => null);
      const m = await ch?.messages.fetch(t.painelMsg.msg).catch(() => null);
      if (!m) return note(i, '<:alert:1475507830932115486> A mensagem do painel não foi encontrada. Envie de novo.');
      await m.edit({ components: painelPublico(g), flags: V2 });
      return note(i, '<:checkverde:1564732303345852426> Painel atualizado.');
    }

    case 'open': return abrir(i, r[0], false);
    case 'openok': return abrir(i, r[0], true);
    case 'openno': return i.update({ components: [text('<:wrong:1564732293812330678> Cancelado.')], flags: V2 });
    case 'fechar':
      if (!tk) return note(i, '<:alert:1475507830932115486> Isto não é um ticket.');
      if (tk.user !== i.user.id && !canManage(i)) return note(i, '<:wrong:1564732293812330678> Só o dono do ticket ou a equipe pode fechar.');
      return reply(i, [text('Confirma o fechamento? O canal será apagado e o histórico enviado por DM.'), row(btn('tk:fecharok', 'Confirmar fechamento', NO, '<:wrong:1564732293812330678>'))]);
    case 'fecharok':
      if (!tk) return note(i, '<:alert:1475507830932115486> Isto não é um ticket.');
      if (tk.user !== i.user.id && !canManage(i)) return note(i, '<:wrong:1564732293812330678> Sem permissão.');
      await i.update({ components: [text('<:lock:1563238033418096802> Fechando ticket...')], flags: V2 });
      return fechar(i.channel, i.user.id);

    case 'staff': return reply(i, [box(g.cor, '### Painel Staff', 'Escolha a ferramenta:'), menu('tk:tool', 'Ferramentas de atendimento', TOOLS)]);
    case 'assumir': {
      if (!tk) return note(i, '<:alert:1475507830932115486> Isto não é um ticket.');
      tk.staff = i.user.id; db.save();
      await i.channel.permissionOverwrites.edit(i.user.id, { ViewChannel: true, SendMessages: true });
      await i.channel.send({ components: [text(`<:checkverde:1564732303345852426> <@${i.user.id}> assumiu este atendimento.`)], flags: V2 });
      return note(i, '<:checkverde:1564732303345852426> Você assumiu o ticket.');
    }
    case 'renomear': return i.showModal(modal('tk:renm', 'Renomear ticket', [['nome', 'Novo nome', { max: 90 }]]));
    case 'renm': await i.channel.setName(i.fields.getTextInputValue('nome')); return note(i, '<:checkverde:1564732303345852426> Ticket renomeado.');
    case 'tool': {
      if (!tk) return note(i, '<:alert:1475507830932115486> Isto não é um ticket.');
      const v = i.values[0];
      if (v === 'assumir') return tkHandle(i, 'assumir', []);
      if (v === 'renomear') return i.showModal(modal('tk:renm', 'Renomear ticket', [['nome', 'Novo nome', { max: 90 }]]));
      if (v === 'fechar') return reply(i, [text('Confirma o fechamento?'), row(btn('tk:fecharok', 'Confirmar fechamento', NO, '<:wrong:1564732293812330678>'))]);
      if (v === 'notificar') { const u = await i.client.users.fetch(tk.user); await u.send(`<:SvSino:1185683536670371850> A equipe de **${i.guild.name}** está te esperando no ticket: ${i.channel.url}`).catch(() => {}); return note(i, '<:checkverde:1564732303345852426> Usuário notificado.'); }
      if (v === 'resolvido') { await i.channel.setName(`<:checkverde:1564732303345852426>・${i.channel.name.replace(/^[^・]*・/, '')}`); return note(i, '<:checkverde:1564732303345852426> Marcado como resolvido.'); }
      if (v === 'prioridade') return reply(i, [menu('tk:prio', 'Prioridade', [['baixa', 'Baixa', '', '<:5251onlinestatus:1495920321872527440>'], ['normal', 'Normal', '', '<:5505idlestatus:1495920364302106754>'], ['alta', 'Alta', '', '<:5505idlestatus:1495920364302106754>'], ['urgente', 'Urgente', '', '<a:89675reddot:1348492795136053348>']])]);
      if (v === 'add') return reply(i, [userSel('tk:addm', 'Quem adicionar?', { min: 1 })]);
      if (v === 'rem') return reply(i, [userSel('tk:remm', 'Quem remover?', { min: 1 })]);
      if (v === 'invalido') { tk.invalido = true; db.save(); return note(i, '<:checkverde:1564732303345852426> Este ticket não gera mais pagamento.'); }
      return;
    }
    case 'prio': tk.prioridade = i.values[0]; db.save(); await i.channel.send({ components: [text(`<:rocket:1564719069049917530> Prioridade definida como **${tk.prioridade}**.`)], flags: V2 }); return i.update({ components: [text('<:checkverde:1564732303345852426> Prioridade atualizada.')], flags: V2 });
    case 'addm': for (const u of i.users.values()) await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true }); return i.update({ components: [text('<:checkverde:1564732303345852426> Membro(s) adicionado(s).')], flags: V2 });
    case 'remm': for (const u of i.users.values()) await i.channel.permissionOverwrites.delete(u.id).catch(() => {}); return i.update({ components: [text('<:checkverde:1564732303345852426> Membro(s) removido(s).')], flags: V2 });
  }
}

function tkEvents(client) {
  client.on('channelDelete', (ch) => { if (ch.guild) { const g = db.G(ch.guild.id); if (g.tk.abertos[ch.id]) { delete g.tk.abertos[ch.id]; db.save(); } } });
}

// ============================================================
// PAGAMENTOS
// ============================================================
const payPublico = ['gerar', 'paguei', 'verificar', 'confirmar', 'paguei'];
const polls = new Map();
const BANCOS = ['nubank.com.br', 'picpay.com', 'bancointer.com.br', 'inter.co', 'mercadopago', 'itau.com.br', 'bradesco', 'c6bank'];

async function mpCriar(token, valor, desc) {
  const r = await fetch('https://api.mercadopago.com/v1/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': `${Date.now()}-${Math.random()}` },
    body: JSON.stringify({ transaction_amount: valor, description: desc.slice(0, 200), payment_method_id: 'pix', payer: { email: 'pagador@example.com' } }),
  });
  const j = await r.json();
  const td = j.point_of_interaction?.transaction_data;
  if (!td) throw new Error(j.message || 'Falha ao criar o pagamento no Mercado Pago.');
  return { id: j.id, copia: td.qr_code, qr64: td.qr_code_base64 };
}
const mpStatus = async (token, id) => (await (await fetch(`https://api.mercadopago.com/v1/payments/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json()).status;

function acompanhar(client, guildId, chId) {
  if (polls.has(chId)) return;
  let n = 0;
  const h = setInterval(async () => {
    const g = db.G(guildId), t = g.tk.abertos[chId];
    if (!t || t.pago || !t.mpId || ++n > 180) { clearInterval(h); polls.delete(chId); return; }
    try {
      if ((await mpStatus(g.pay.mpToken, t.mpId)) === 'approved') {
        clearInterval(h); polls.delete(chId);
        const guild = client.guilds.cache.get(guildId), ch = guild?.channels.cache.get(chId);
        if (ch) await entregar(guild, ch, t);
      }
    } catch {}
  }, 10000);
  polls.set(chId, h);
}

async function lerEmails(im, tentativa) {
  const { ImapFlow } = require('imapflow');
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: im.email, pass: im.senha }, logger: false });
  await c.connect();
  const achados = [];
  const lock = await c.getMailboxLock('INBOX');
  try {
    const uids = await c.search({ seen: false, since: new Date(Date.now() - 86400000) }, { uid: true });
    const remet = (im.remetentes || '').split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const uid of uids || []) {
      const m = await c.fetchOne(uid, { source: true }, { uid: true });
      const raw = m.source.toString('utf8');
      if (!(remet.length ? remet : BANCOS).some((x) => raw.toLowerCase().includes(x))) continue;
      if (!/pix/i.test(raw)) continue;
      const vals = [...raw.matchAll(/R\$\s?([\d.]+,\d{2})/g)].map((x) => parseFloat(x[1].replace(/\./g, '').replace(',', '.')));
      if (tentativa) { achados.push(...vals); continue; }
      achados.push({ uid, vals });
    }
    if (!tentativa) for (const a of achados) await c.messageFlagsAdd(a.uid, ['\\Seen'], { uid: true });
  } finally { lock.release(); await c.logout(); }
  return achados;
}

async function tickImap(client) {
  for (const gid of db.allGuildIds()) {
    const g = db.G(gid), im = g.pay.imap;
    if (!g.pay.ativo || g.pay.pix !== 'imap' || !im.ligado || !im.email) continue;
    const pend = Object.entries(g.tk.abertos).filter(([, t]) => t.tipo === 'compra' && !t.pago && t.aguardaImap);
    if (!pend.length) continue;
    try {
      const mails = await lerEmails(im, false);
      const valores = mails.flatMap((m) => m.vals);
      for (const [chId, t] of pend) {
        const alvo = t.valorPix ?? t.valor;
        if (valores.some((v) => Math.abs(v - alvo) < 0.005)) {
          const guild = client.guilds.cache.get(gid), ch = guild?.channels.cache.get(chId);
          if (ch) await entregar(guild, ch, t);
        }
      }
    } catch (e) { console.error('[IMAP]', e.message); }
  }
}

const payPainel = (g, quem) => [
  box(g.cor, '### Definições de Pagamentos', `Olá ${quem},`, '• Selecione a opção de pagamento que deseja configurar.',
    `**Sistema de Pagamentos (Status)**\n${g.pay.ativo ? 'Ligado' : 'Desligado'}`,
    '**Informações**\nO gateway marcado abaixo é o responsável por processar os pedidos. Com o sistema desligado, os clientes não conseguem comprar.',
    '**Semi-Automático x Automático**\n**Semi-Automático:** o cliente paga na sua chave Pix e a staff confirma o pagamento na mão.\n**Mercado Pago:** o Pix é gerado e aprovado sozinho.\n**IMAP Automático:** o bot lê o e-mail de "Pix recebido" do banco e aprova sozinho.',
    `**Gateway Pix atual:** ${{ semi: 'Semi-Automático', mp: 'Mercado Pago', imap: 'IMAP Automático' }[g.pay.pix]}`, footer()),
  row(btn('pay:tog', `Sistema: ${g.pay.ativo ? 'Ligado' : 'Desligado'}`, g.pay.ativo ? OK : S, '<:ba_wifi:1564372991557640212>'), btn('pay:semi', 'Semi-Automático', g.pay.pix === 'semi' ? P : S, '<:livroabertocapa:1545640537657311302>'), btn('pay:imap', 'IMAP Automático', g.pay.pix === 'imap' ? P : S, '<:raio_StorM:1541900278134214799>')),
  row(btn('pay:mp', 'Mercado Pago', g.pay.pix === 'mp' ? P : S, '<:card:1564732318118187058>'), btn('pay:realpay', 'Real Pay', S, '<:MALETA:1569747283522883634>')),
  menu('pay:pix', '[PIX] Selecionar Gateway responsável', [['semi', 'Semi-Automático', 'Chave Pix + confirmação da staff', '<:livroabertocapa:1545640537657311302>'], ['mp', 'Mercado Pago', 'Pix automático via API', '<:card:1564732318118187058>'], ['imap', 'IMAP Automático', 'Aprovação pelo e-mail do banco', '<:raio_StorM:1541900278134214799>']]),
  row(btn('cfg:home', 'Voltar', S, '<:play:1537899434787078286>')),
];

const imapScreen = (g) => {
  const im = g.pay.imap;
  return [
    box(g.cor, '### IMAP Automático', `**Status:** ${im.ligado ? 'ligado' : im.email ? 'desligado' : 'Não configurado'}\n**Chave Pix:** \`${g.pay.chave || 'Não definida'}\``,
      '**Como funciona**\nConecte o Gmail que recebe o aviso de "Pix recebido" do seu banco. Quando o e-mail com o valor exato do pedido chegar, o bot aprova e entrega sozinho.',
      '**Centavos únicos (opcional)**\nSó quando 2 pedidos pendentes teriam o mesmo valor, um deles paga 1 a 3 centavos a mais pro bot saber qual foi pago.',
      '**Sistema instável**\nDepende do e-mail do banco e do Gmail, então pode não funcionar 100%. Se algum pedido for pago e não aprovar, use *Confirmar pagamento* no ticket.', footer()),
    row(btn('pay:imap_conn', 'Conectar Gmail', P, '<:mail2:1563253223190438000>'), btn('pay:imap_lig', im.ligado ? 'Desligar IMAP' : 'Ligar IMAP', im.ligado ? S : OK, '<:checkverde:1564732303345852426>'), btn('pay:imap_test', 'Testar', S, '<:lupa:1548357823199707276>')),
    row(btn('pay:imap_tut', 'Tutorial', S, '<:livroabertocapa:1545640537657311302>'), btn('pay:imap_cent', `Centavos únicos: ${im.centavos ? 'ligado' : 'desligado'}`, im.centavos ? OK : S, '<:nuvem_StorM:1541900206935773224>'), btn('pay:painel', 'Voltar', S, '<:play:1537899434787078286>')),
  ];
};

async function payOferta(ch, g, t) {
  await ch.send({ components: [row(btn('loja:cupom', 'Usar cupom', S, '<:present:1433169561615863879>'), btn('pay:gerar', 'Gerar pagamento', OK, '<:card:1564732318118187058>'), btn('pay:confirmar', 'Confirmar pagamento', S, '<:checkverde:1564732303345852426>'))], flags: V2 });
}

async function payGerar(i, g, t) {
  if (t.pago) return note(i, '<:checkverde:1564732303345852426> Esse pedido já foi pago.');
  if (t.invalido) return note(i, '<:alert:1475507830932115486> Este ticket não gera pagamento.');
  const p = g.produtos[t.pid], v = p?.variantes[t.vid];
  if (!v) return note(i, '<:wrong:1564732293812330678> Produto indisponível.');
  if (t.valor <= 0) { await i.deferUpdate?.().catch(() => {}); return entregar(i.guild, i.channel, t); }
  const modo = g.pay.pix;
  await i.deferReply();
  if (modo === 'mp') {
    if (!g.pay.mpToken) return i.editReply('<:wrong:1564732293812330678> Mercado Pago não configurado.');
    const pg = await mpCriar(g.pay.mpToken, t.valor, `${p.titulo} - ${v.titulo}`).catch((e) => ({ erro: e.message }));
    if (pg.erro) return i.editReply(`<:wrong:1564732293812330678> ${pg.erro}`);
    t.mpId = pg.id; db.save(); acompanhar(i.client, i.guildId, i.channelId);
    await i.editReply({ components: [box(g.cor, '### <:card:1564732318118187058> Pagamento via Pix', `**Valor:** ${money(t.valor)}\nCopie o código abaixo e pague no app do seu banco. A aprovação é automática.`, `\`\`\`\n${pg.copia}\n\`\`\``), row(btn('pay:verificar', 'Verificar pagamento', S, '<a:greenfallens:1540170448392822891>'))], flags: V2 });
    return i.channel.send({ files: [new AttachmentBuilder(Buffer.from(pg.qr64, 'base64'), { name: 'qrcode.png' })] });
  }
  let valor = t.valor;
  if (modo === 'imap' && g.pay.imap.centavos) {
    const usados = Object.values(g.tk.abertos).filter((x) => x !== t && !x.pago && x.aguardaImap).map((x) => x.valorPix ?? x.valor);
    for (let k = 0; k <= 3 && usados.some((u) => Math.abs(u - valor) < 0.005); k++) valor = Math.round((t.valor + (k + 1) * 0.01) * 100) / 100;
  }
  t.valorPix = valor; t.aguardaImap = modo === 'imap'; db.save();
  if (!g.pay.chave) return i.editReply('<:wrong:1564732293812330678> A chave Pix da loja não foi configurada.');
  return i.editReply({ components: [box(g.cor, '### <:card:1564732318118187058> Pagamento via Pix', `**Valor:** ${money(valor)}\n**Chave Pix:**\n\`\`\`\n${g.pay.chave}\n\`\`\``,
    modo === 'imap' ? 'Pague **exatamente** esse valor. A aprovação é automática.' : 'Após pagar, clique em **Já paguei** e aguarde a equipe confirmar.'),
    row(...(modo === 'imap' ? [] : [btn('pay:paguei', 'Já paguei', OK, '<:checkverde:1564732303345852426>')]), btn('pay:verificar', 'Verificar pagamento', S, '<a:greenfallens:1540170448392822891>'))].filter((x) => x.components?.length !== 0), flags: V2 });
}

async function payHandle(i, a, r) {
  const g = db.G(i.guildId), pay = g.pay, t = g.tk.abertos[i.channelId];
  switch (a) {
    case 'painel': return show(i, payPainel(g, `<@${i.user.id}>`));
    case 'tog': {
      const ok = pay.pix === 'semi' ? pay.chave : pay.pix === 'mp' ? pay.mpToken : pay.imap.email && pay.chave;
      if (!pay.ativo && !ok) return note(i, '<:alert:1475507830932115486> Configure o gateway escolhido antes de ligar o sistema.');
      pay.ativo = !pay.ativo; db.save(); return show(i, payPainel(g, `<@${i.user.id}>`));
    }
    case 'semi': return i.showModal(modal('pay:m_semi', 'Semi-Automático', [['chave', 'Sua chave Pix', { value: pay.chave, max: 120 }]]));
    case 'm_semi': pay.chave = i.fields.getTextInputValue('chave').trim(); pay.pix = 'semi'; db.save(); return show(i, payPainel(g, `<@${i.user.id}>`));
    case 'mp': return i.showModal(modal('pay:m_mp', 'Mercadopago', [['token', 'Access Token', { long: true, ph: 'APP_USR-', max: 400 }]]));
    case 'm_mp': pay.mpToken = i.fields.getTextInputValue('token').trim(); pay.pix = 'mp'; db.save(); return show(i, payPainel(g, `<@${i.user.id}>`));
    case 'realpay': return note(i, '<a:alerta:1455210730386362520> O Real Pay é um serviço da plataforma original e não pode ser clonado. Use Mercado Pago, IMAP ou Semi-Automático.');
    case 'pix': pay.pix = i.values[0]; db.save(); return show(i, payPainel(g, `<@${i.user.id}>`));
    case 'imap': pay.pix = 'imap'; db.save(); return show(i, imapScreen(g));

    case 'imap_conn': return i.showModal(modal('pay:m_imap', 'Gmail (IMAP) — aprovação por e-mail', [
      ['email', 'Gmail que recebe o aviso do Pix', { value: pay.imap.email, ph: 'minhaloja@gmail.com' }],
      ['senha', 'Senha de app do Gmail (16 letras)', { ph: 'abcd efgh ijkl mnop' }],
      ['chave', 'Sua chave Pix', { value: pay.chave }],
      ['rem', 'Remetentes do banco (opcional)', { long: true, req: false, value: pay.imap.remetentes, ph: 'um por linha: nubank.com.br\ntodomundo@nubank.com.br' }]]));
    case 'm_imap': {
      const f = (k) => i.fields.getTextInputValue(k).trim();
      pay.imap.email = f('email'); pay.imap.senha = f('senha').replace(/\s/g, ''); pay.chave = f('chave'); pay.imap.remetentes = f('rem'); pay.pix = 'imap'; db.save();
      return show(i, imapScreen(g));
    }
    case 'imap_lig': if (!pay.imap.email) return note(i, '<:alert:1475507830932115486> Conecte o Gmail primeiro.'); pay.imap.ligado = !pay.imap.ligado; db.save(); return show(i, imapScreen(g));
    case 'imap_cent': pay.imap.centavos = !pay.imap.centavos; db.save(); return show(i, imapScreen(g));
    case 'imap_test': {
      if (!pay.imap.email) return note(i, '<:alert:1475507830932115486> Conecte o Gmail primeiro.');
      await i.deferReply({ flags: 64 });
      try { const v = await lerEmails(pay.imap, true); return i.editReply(`<:checkverde:1564732303345852426> Conexão OK. ${v.length} valor(es) de Pix encontrados nos e-mails não lidos das últimas 24h.`); }
      catch (e) { return i.editReply(`<:wrong:1564732293812330678> Falha ao conectar: ${e.message}\nConfira se o IMAP está ativo no Gmail e se a senha é uma *senha de app*. (Rode \`npm i imapflow\` se ainda não instalou.)`); }
    }
    case 'imap_tut': return reply(i, [box(g.cor, '### <:livroabertocapa:1545640537657311302> Tutorial — IMAP', '**1.** No Gmail, ative o IMAP (Configurações → Encaminhamento e POP/IMAP).', '**2.** Ative a verificação em 2 etapas e crie uma *senha de app* em myaccount.google.com/apppasswords.', '**3.** No app do seu banco, ative o e-mail de "Pix recebido" e encaminhe para esse Gmail.', '**4.** Clique em *Conectar Gmail*, preencha, *Testar* e depois *Ligar IMAP*.')]);

    case 'gerar':
      if (!t || t.tipo !== 'compra') return note(i, '<:alert:1475507830932115486> Isto não é um pedido.');
      if (t.user !== i.user.id && !canManage(i)) return note(i, '<:wrong:1564732293812330678> Só o dono do pedido gera o pagamento.');
      return payGerar(i, g, t);
    case 'paguei': {
      if (!t) return;
      return i.reply({ components: [text(`<:SvSino:1185683536670371850> <@${i.user.id}> informou que pagou **${money(t.valorPix ?? t.valor)}**. Equipe, confira e use **Confirmar pagamento**.`)], flags: V2 });
    }
    case 'verificar': {
      if (!t || t.pago) return note(i, t?.pago ? '<:checkverde:1564732303345852426> Pedido já pago.' : '<:alert:1475507830932115486> Nada para verificar.');
      if (g.pay.pix === 'mp' && t.mpId) {
        const st = await mpStatus(pay.mpToken, t.mpId).catch(() => null);
        if (st === 'approved') { await i.deferUpdate().catch(() => {}); return entregar(i.guild, i.channel, t); }
        return note(i, `<:clock:1564732322765607093> Status do pagamento: **${st || 'desconhecido'}**.`);
      }
      return note(i, g.pay.pix === 'imap' ? '<:clock:1564732322765607093> Ainda não identifiquei o pagamento. O bot confere o e-mail a cada ~45s.' : '<:clock:1564732322765607093> No modo semi-automático a equipe confirma o pagamento na mão.');
    }
    case 'confirmar':
      if (!t || t.tipo !== 'compra') return note(i, '<:alert:1475507830932115486> Isto não é um pedido.');
      if (!canManage(i)) return note(i, '<:wrong:1564732293812330678> Só a equipe confirma pagamentos.');
      if (t.pago) return note(i, '<:checkverde:1564732303345852426> Esse pedido já foi pago.');
      await i.reply({ components: [text(`<:checkverde:1564732303345852426> Pagamento confirmado por <@${i.user.id}>.`)], flags: V2 });
      return entregar(i.guild, i.channel, t);
  }
}

function payEvents(client) {
  setInterval(() => tickImap(client), 45000);
  for (const gid of db.allGuildIds()) for (const [chId, t] of Object.entries(db.G(gid).tk.abertos)) if (t.mpId && !t.pago) acompanhar(client, gid, chId);
}

// ============================================================
// SEGURANÇA
// ============================================================
const PUN = { ban: 'Banir', kick: 'Expulsar', cargos: 'Remover cargos' };
const LIM = [['ban', 'Banimentos'], ['kick', 'Expulsões'], ['canais', 'Canais deletados'], ['cargos', 'Cargos deletados'], ['webhooks', 'Webhooks criados']];

const segPainel = (g, quem) => {
  const s = g.seg;
  return [
    box(g.cor, '### Segurança / Anti-Raid', `Boa noite ${quem}`,
      'Proteção automática contra: bots adicionados sem autorização, banimentos/expulsões em massa, exclusão em massa de canais/cargos e criação suspeita de webhooks.',
      `**Status geral:** ${s.ativo ? '<:checkverde:1564732303345852426> Ativado' : '<:wrong:1564732293812330678> Desativado'}\n**Bloquear bots não autorizados:** ${s.bloquearBots ? '<:checkverde:1564732303345852426> Ativado' : '<:wrong:1564732293812330678> Desativado'}\n**Punição automática:** ${PUN[s.punicao]}\n**Canal de logs:** ${s.logs ? `<#${s.logs}>` : '`Não definido`'}\n**Whitelist:** ${s.wlCargos.length} cargo(s), ${s.wlUsers.length} usuário(s)`,
      `**Limites de disparo (anti-nuke):**\n${LIM.map(([k, n]) => `${n}: até ${s.limites[k]} em 60s`).join('\n')}`, footer()),
    row(btn('seg:tog', s.ativo ? 'Desativar Sistema' : 'Ativar Sistema', s.ativo ? S : OK, '<:security:1548357878807789650>'), btn('seg:bots', s.bloquearBots ? 'Desativar Anti-Bot' : 'Ativar Anti-Bot', S, '<:bot:1563238173092487168>')),
    row(btn('seg:logs', 'Canal de Logs', S, '<:livroabertocapa:1545640537657311302>'), btn('seg:pun', 'Punição', NO, '<:config:1564719052042014790>')),
    row(btn('seg:wl', 'Whitelist', S, '<:check:1563238050551701596>'), btn('seg:lim', 'Limites', S, '⏱️')),
    row(btn('seg:bloq', 'Bloquear Usuário', NO, '<:negativo:1456887407499808848>')),
    row(btn('cfg:home', 'Voltar', S, '<:play:1537899434787078286>')),
  ];
};

const wlScreen = (g) => [
  box(g.cor, '### Whitelist — Anti-Raid', 'Cargos e usuários na whitelist nunca são punidos pelo anti-raid, e podem adicionar bots livremente (o dono do servidor já é sempre ignorado automaticamente).',
    `**Cargos:** ${g.seg.wlCargos.length ? g.seg.wlCargos.map((r) => `<@&${r}>`).join(' ') : 'Nenhum'}\n**Usuários:** ${g.seg.wlUsers.length ? g.seg.wlUsers.map((u) => `<@${u}>`).join(' ') : 'Nenhum'}`),
  roleSel('seg:wlroles', 'Selecione os cargos da whitelist'),
  row(btn('seg:wluser', 'Adicionar Usuário por ID', S, '<:MAIS:1531358597009637546>'), btn('seg:wlclear', 'Limpar Usuários', NO, '<:lixeiraxmark:1545530370001469560>')),
  row(btn('seg:painel', 'Voltar', S, '<:play:1537899434787078286>')),
];

async function segHandle(i, a, r) {
  const g = db.G(i.guildId), s = g.seg, quem = `<@${i.user.id}>`;
  switch (a) {
    case 'painel': return show(i, segPainel(g, quem));
    case 'tog': s.ativo = !s.ativo; db.save(); return show(i, segPainel(g, quem));
    case 'bots': s.bloquearBots = !s.bloquearBots; db.save(); return show(i, segPainel(g, quem));
    case 'logs': return reply(i, [text('Selecione o canal de logs da segurança'), chanSel('seg:logsel', 'Clique e selecione o canal')]);
    case 'logsel': s.logs = i.channels.first().id; db.save(); return i.update({ components: [text(`<:checkverde:1564732303345852426> Canal de logs: <#${s.logs}>`)], flags: V2 });
    case 'pun': return reply(i, [menu('seg:punsel', 'Escolha a punição', Object.entries(PUN).map(([k, v]) => [k, v]))]);
    case 'punsel': s.punicao = i.values[0]; db.save(); return i.update({ components: [text(`<:checkverde:1564732303345852426> Punição: **${PUN[s.punicao]}**`)], flags: V2 });
    case 'lim': return i.showModal(modal('seg:m_lim', 'Limites do Anti-Raid', LIM.map(([k, n]) => [k, `${n} (máx/60s)`, { value: String(s.limites[k]), max: 3 }])));
    case 'm_lim': for (const [k] of LIM) s.limites[k] = Math.max(1, parseInt(i.fields.getTextInputValue(k)) || 3); db.save(); return show(i, segPainel(g, quem));
    case 'wl': return show(i, wlScreen(g));
    case 'wlroles': s.wlCargos = [...i.roles.keys()]; db.save(); return show(i, wlScreen(g));
    case 'wluser': return i.showModal(modal('seg:m_wl', 'Whitelist', [['id', 'ID do usuário', { max: 25 }]]));
    case 'm_wl': { const id = i.fields.getTextInputValue('id').trim(); if (!/^\d{15,25}$/.test(id)) return note(i, '<:wrong:1564732293812330678> ID inválido.'); if (!s.wlUsers.includes(id)) s.wlUsers.push(id); db.save(); return show(i, wlScreen(g)); }
    case 'wlclear': s.wlUsers = []; db.save(); return show(i, wlScreen(g));
    case 'bloq': return i.showModal(modal('seg:m_bloq', 'Bloquear Usuário', [['id', 'ID do usuário', { max: 25 }]]));
    case 'm_bloq': {
      const id = i.fields.getTextInputValue('id').trim();
      if (!/^\d{15,25}$/.test(id)) return note(i, '<:wrong:1564732293812330678> ID inválido.');
      if (!s.bloqueados.includes(id)) s.bloqueados.push(id); db.save();
      await i.guild.members.ban(id, { reason: 'Bloqueado pelo painel de segurança' }).catch(() => {});
      return note(i, `<:negativo:1456887407499808848> <@${id}> foi bloqueado e banido (se estava no servidor). Se tentar entrar de novo, será banido.`);
    }
  }
}

const contagens = new Map();
const imune = (guild, id) => {
  const s = db.G(guild.id).seg;
  if (id === guild.ownerId || id === guild.client.user.id || s.wlUsers.includes(id)) return true;
  const m = guild.members.cache.get(id);
  return !!m && s.wlCargos.some((r) => m.roles.cache.has(r));
};
async function executor(guild, type) {
  const logs = await guild.fetchAuditLogs({ type, limit: 1 }).catch(() => null);
  const e = logs?.entries.first();
  return e && Date.now() - e.createdTimestamp < 6000 ? e : null;
}
async function punir(guild, id, motivo) {
  const g = db.G(guild.id), s = g.seg;
  const m = await guild.members.fetch(id).catch(() => null);
  let r = 'sem ação';
  try {
    if (s.punicao === 'ban') { await guild.members.ban(id, { reason: `Anti-raid: ${motivo}` }); r = 'banido'; }
    else if (s.punicao === 'kick') { await m?.kick(`Anti-raid: ${motivo}`); r = 'expulso'; }
    else if (m) { await m.roles.set([], `Anti-raid: ${motivo}`); r = 'cargos removidos'; }
  } catch (e) { r = `falha ao punir (${e.message})`; }
  const alvo = s.logs && guild.channels.cache.get(s.logs);
  alvo?.send({ components: [box(g.cor, '### <a:zw_alerta:1317940170313564201> Anti-Raid acionado', `**Usuário:** <@${id}>\n**Motivo:** ${motivo}\n**Resultado:** ${r}`)], flags: V2 }).catch(() => {});
}
async function conta(guild, tipo, type) {
  const g = db.G(guild.id);
  if (!g.seg.ativo) return;
  const e = await executor(guild, type);
  if (!e?.executor || imune(guild, e.executor.id)) return;
  const k = `${guild.id}:${e.executor.id}:${tipo}`;
  const lista = (contagens.get(k) || []).filter((t) => Date.now() - t < 60000);
  lista.push(Date.now()); contagens.set(k, lista);
  if (lista.length >= g.seg.limites[tipo]) { contagens.delete(k); await punir(guild, e.executor.id, `limite de ${tipo} excedido (${lista.length}/60s)`); }
}

function segEvents(client) {
  client.on('guildBanAdd', (b) => conta(b.guild, 'ban', AuditLogEvent.MemberBanAdd));
  client.on('guildMemberRemove', async (m) => { const e = await executor(m.guild, AuditLogEvent.MemberKick); if (e && e.targetId === m.id) conta(m.guild, 'kick', AuditLogEvent.MemberKick); });
  client.on('channelDelete', (c) => c.guild && conta(c.guild, 'canais', AuditLogEvent.ChannelDelete));
  client.on('roleDelete', (r) => conta(r.guild, 'cargos', AuditLogEvent.RoleDelete));
  client.on('webhooksUpdate', (c) => c.guild && conta(c.guild, 'webhooks', AuditLogEvent.WebhookCreate));
  client.on('guildMemberAdd', async (m) => {
    const g = db.G(m.guild.id), s = g.seg;
    if (s.bloqueados.includes(m.id)) return m.ban({ reason: 'Usuário bloqueado no painel' }).catch(() => {});
    if (!s.ativo || !s.bloquearBots || !m.user.bot) return;
    const e = await executor(m.guild, AuditLogEvent.BotAdd);
    if (e?.executor && imune(m.guild, e.executor.id)) return;
    await m.kick('Anti-raid: bot não autorizado').catch(() => {});
    if (e?.executor) await punir(m.guild, e.executor.id, `adicionou o bot ${m.user.tag} sem autorização`);
    logTo(m.guild, 'sistema', [box(g.cor, '### <:bot:1563238173092487168> Bot bloqueado', `${m.user.tag} foi expulso por não estar autorizado.`)]);
  });
}

// ============================================================
// CONFIG
// ============================================================
const LOGS = [
  ['tickets', 'Logs de Ticket', 'Logs de Ticket'], ['sistema', 'Logs Sistema', 'Logs de Sistema'], ['entrada', 'Log de Entrada', 'Logs de Entrada'],
  ['saida', 'Log de Saída', 'Logs de Saída'], ['vendas', 'Logs de Vendas', 'Logs de Vendas'], ['entregas', 'Logs Entregas', 'Logs de Entregas'],
  ['feedbacks', 'Canal Feedbacks', 'Canal de Feedbacks'], ['mensagens', 'Logs de Mensagens', 'Logs de Mensagens (editadas e apagadas)'],
];

const cfgHome = () => [
  text('Escolha a opção que deseja configurar.'),
  row(btn('cfg:cargos', 'Gerenciar Cargos', S, '<:users:1564732323809861843>'), btn('cfg:logs', 'Gerenciar Logs', S, '<:livroabertocapa:1545640537657311302>')),
  row(btn('pay:painel', 'Formas de Pagamento', S, '<:card:1564732318118187058>'), btn('seg:painel', 'Segurança', S, '<:security:1548357878807789650>'), btn('cfg:mais', 'Mais opções', S, '<:configbot:1540717796332273736>')),
  row(btn('hub:main', 'Voltar', S, '<:play:1537899434787078286>')),
];

const cfgCargos = (g, quem) => [
  box(0xf0b132, `Boa noite ${quem}, defina o cargo para administradores.`, '**Escolha com atenção**, pois esse cargo terá acesso completo a todas as informações do bot.',
    g.cargosAdmin.length ? `**Atuais:** ${g.cargosAdmin.map((r) => `<@&${r}>`).join(' ')}` : '*Nenhum cargo definido.*'),
  roleSel('cfg:cargosel', 'Clique e selecione o cargo'),
  row(btn('cfg:home', 'Voltar', S, '<:play:1537899434787078286>')),
];

const cfgLogs = (g, quem) => {
  const l = (k) => (g.logs[k] ? `<#${g.logs[k]}>` : '`não definido`');
  const botoes = LOGS.map(([k, label]) => btn(`cfg:log:${k}`, label, S, '<:livroabertocapa:1545640537657311302>'));
  const definidos = LOGS.filter(([k]) => g.logs[k]).map(([k, , nome]) => [k, nome]);
  return [
    box(g.cor, '### Definir Canais de Logs', `Olá, ${quem}\n\n• **Selecione abaixo a opção deseja configurar.**`, LOGS.map(([k, , nome]) => `**${nome}:** ${l(k)}`).join('\n')),
    row(...botoes.slice(0, 3)), row(...botoes.slice(3, 6)), row(...botoes.slice(6)),
    definidos.length ? menu('cfg:logrem', 'Remover um canal de log (não apaga o canal)', definidos.map(([k, n]) => [k, n])) : null,
    row(btn('cfg:logauto', 'Criar logs automaticamente', OK, '<:MAIS:1531358597009637546>'), btn('cfg:home', 'Voltar', S, '<:play:1537899434787078286>')),
  ].filter(Boolean);
};

const cfgMais = (g, guildName) => [
  new ContainerBuilder().setAccentColor(g.cor).addTextDisplayComponents(text('## <:configbot:1540717796332273736> Configurações'), text(`**${guildName}**\nSó você vê esse painel — escolha abaixo o que quer alterar.`))
    .addSeparatorComponents(sep()).addTextDisplayComponents(text(`### <:design:1535029830372819057> Aparência\n**Cor principal:** \`${hexStr(g.cor)}\``))
    .addSeparatorComponents(sep()).addTextDisplayComponents(text(`### <:Snow_Carrinho:1522716182459842650> Vendas e pagamentos\n**Sistema de pagamentos:** ${g.pay.ativo ? '<:checkverde:1564732303345852426> Ligado' : '<:wrong:1564732293812330678> Desligado'}\n**Aviso de venda (DM):** ${g.vendaDM ? '<:checkverde:1564732303345852426> Ativado' : '<:wrong:1564732293812330678> Desativado'}`))
    .addSeparatorComponents(sep()).addTextDisplayComponents(text(`### <:pasta:1563968810288029807> Canais\n**Solicitações:** ${g.canalSolic ? `<#${g.canalSolic}>` : 'não definido'}`)),
  menu('cfg:mais_sel', 'O que você quer configurar?', [['cor', 'Cor principal', 'Cor padrão dos painéis e anúncios', '<:design:1535029830372819057>'], ['dm', 'Aviso de venda (DM)', 'Liga ou desliga o envio do produto por DM', '<:mail2:1563253223190438000>'], ['solic', 'Canal de solicitações', 'Onde chegam os pedidos de produto', '<:text:1564732295749828728>']]),
  row(btn('cfg:fechar', 'Fechar', NO, '<:wrong:1564732293812330678>')),
];

async function logAuto(i, g) {
  const cat = await i.guild.channels.create({
    name: 'LOGS DA LOJA', type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: i.guild.id, deny: [PermissionFlagsBits.ViewChannel] }, { id: i.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] }, ...g.cargosAdmin.map((r) => ({ id: r, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] }))],
  });
  for (const [k] of LOGS) {
    const ch = await i.guild.channels.create({ name: `logs│${k}`, type: ChannelType.GuildText, parent: cat.id });
    g.logs[k] = ch.id;
  }
  db.save();
}

async function cfgHandle(i, a, r) {
  const g = db.G(i.guildId), quem = `<@${i.user.id}>`;
  switch (a) {
    case 'home': return show(i, cfgHome());
    case 'cargos': return show(i, cfgCargos(g, quem));
    case 'cargosel': g.cargosAdmin = [...i.roles.keys()]; db.save(); return show(i, cfgCargos(g, quem));
    case 'logs': return show(i, cfgLogs(g, quem));
    case 'log': return reply(i, [text(`Selecione o canal para **${LOGS.find(([k]) => k === r[0])[2]}**`), chanSel(`cfg:logch:${r[0]}`, 'Clique e selecione o canal')]);
    case 'logch': g.logs[r[0]] = i.channels.first().id; db.save(); return i.update({ components: [text(`<:checkverde:1564732303345852426> Canal definido: <#${g.logs[r[0]]}>`)], flags: V2 });
    case 'logrem': delete g.logs[i.values[0]]; db.save(); return show(i, cfgLogs(g, quem));
    case 'logauto': {
      await i.update({ components: [text('<:clock:1564732322765607093> Criando canais de log...')], flags: V2 });
      try { await logAuto(i, g); } catch (e) { return i.editReply({ components: [text(`<:wrong:1564732293812330678> Não consegui criar os canais: ${e.message}`)], flags: V2 }); }
      return i.editReply({ components: cfgLogs(g, quem), flags: V2 });
    }
    case 'mais': return show(i, cfgMais(g, i.guild.name));
    case 'mais_sel': {
      const v = i.values[0];
      if (v === 'cor') return i.showModal(modal('cfg:m_cor', 'Cor principal', [['cor', 'Cor (hex)', { value: hexStr(g.cor), ph: '#2b2d31' }]]));
      if (v === 'dm') { g.vendaDM = !g.vendaDM; db.save(); return show(i, cfgMais(g, i.guild.name)); }
      return reply(i, [text('Selecione o canal de solicitações'), chanSel('cfg:solicch', 'Clique e selecione o canal')]);
    }
    case 'm_cor': { const c = hex(i.fields.getTextInputValue('cor')); if (c === null) return note(i, '<:wrong:1564732293812330678> Cor inválida. Use algo como #2b2d31.'); g.cor = c; db.save(); return show(i, cfgMais(g, i.guild.name)); }
    case 'solicch': g.canalSolic = i.channels.first().id; db.save(); return i.update({ components: [text(`<:checkverde:1564732303345852426> Canal de solicitações: <#${g.canalSolic}>`)], flags: V2 });
    case 'fechar': return show(i, [box(g.cor, '### <:checkverde:1564732303345852426> Painel fechado', 'Use `/painel` → Configurações → Mais opções para abrir de novo.')]);
  }
}

function cfgEvents(client) {
  client.on('guildMemberAdd', (m) => { const g = db.G(m.guild.id); logTo(m.guild, 'entrada', [box(g.cor, '### <:pasta:1563968810288029807> Membro entrou', `<@${m.id}> (${m.user.tag})\n**Conta criada:** <t:${Math.floor(m.user.createdTimestamp / 1000)}:R>`)]); });
  client.on('guildMemberRemove', (m) => { const g = db.G(m.guild.id); logTo(m.guild, 'saida', [box(g.cor, '### <:pasta:1563968810288029807> Membro saiu', `<@${m.id}> (${m.user?.tag || m.id})`)]); });
  client.on('messageDelete', (m) => {
    if (!m.guild || m.author?.bot) return;
    logTo(m.guild, 'mensagens', [box(db.G(m.guild.id).cor, '### <:lixeiraxmark:1545530370001469560> Mensagem apagada', `**Autor:** ${m.author ? `<@${m.author.id}>` : 'desconhecido'}\n**Canal:** <#${m.channelId}>\n${(m.content || '*sem texto em cache*').slice(0, 1500)}`)]);
  });
  client.on('messageUpdate', (o, n) => {
    if (!n.guild || n.author?.bot || o.content === n.content) return;
    logTo(n.guild, 'mensagens', [box(db.G(n.guild.id).cor, '### <:lapis:1545532499768123392> Mensagem editada', `**Autor:** <@${n.author?.id}>\n**Canal:** <#${n.channelId}>\n**Antes:** ${(o.content || '*sem cache*').slice(0, 700)}\n**Depois:** ${(n.content || '').slice(0, 700)}`)]);
  });
}

// ============================================================
// FERRAMENTAS
// ============================================================
const fePublico = ['sj', 'auth_ok', 'sug_v', 'sug_a', 'sep_open', 'sep_m', 'totp_open', 'totp_m', 'sol_open', 'sol_m'];
const VOLTAR = row(btn('hub:main', 'Voltar', S, '<:play:1537899434787078286>'));
const VOLTA_EX = btn('fe:extras', 'Voltar', S, '<:play:1537899434787078286>');
const rascunhos = new Map();
const hashTxt = (s) => crypto.createHash('sha1').update(norm(s)).digest('hex').slice(0, 12);

const autoScreen = (g) => {
  const autos = Object.entries(g.fe.auto);
  const lista = autos.length ? autos.map(([, a]) => `${a.ativa ? '<:5251onlinestatus:1495920321872527440>' : '<:pause:1537899430085398609>'} <#${a.canal}> — a cada ${a.min} min (${a.v2 ? 'Components V2' : 'normal'})`).join('\n')
    : '**Nenhuma automensagem ativa por aqui ainda.**\n<:MAIS:1531358597009637546> Toque em *Nova Automensagem* para criar a primeira.\n<:lampada:1547031496777408582> Use `{servidor}`, `{membros}` e `{canal}` no texto.';
  return [
    box(g.cor, '### <:clock:1555260447828213842> Central de Automensagens', 'Mensagens recorrentes que se renovam sozinhas: a antiga some e a nova aparece, sem poluir o canal.', lista),
    row(btn('fe:a_novo', 'Nova Automensagem', OK, '<:MAIS:1531358597009637546>'), btn('fe:auto', 'Atualizar', S, '<a:greenfallens:1540170448392822891>'), btn('fe:a_stop', 'Parar Todas', NO, '⬜')),
    autos.length ? menu('fe:a_ger', 'Gerenciar automensagem', autos.slice(0, 25).map(([id, a]) => [id, a.msg.slice(0, 50), `A cada ${a.min} min`, a.ativa ? '<:5251onlinestatus:1495920321872527440>' : '<:pause:1537899430085398609>'])) : null,
    VOLTAR,
  ].filter(Boolean);
};

async function enviarAuto(guild, id) {
  const g = db.G(guild.id), a = g.fe.auto[id];
  const ch = a && await canalTexto(guild, a.canal);
  if (!ch) return false;
  if (a.msgId) { const velho = await ch.messages.fetch(a.msgId).catch(() => null); await velho?.delete().catch(() => {}); }
  const corpo = vars(a.msg, guild, ch);
  const pingue = a.cargo ? `<@&${a.cargo}>` : '';
  let m;
  if (a.v2) {
    const c = new ContainerBuilder().setAccentColor(g.cor).addTextDisplayComponents(text(corpo));
    if (a.img) c.addMediaGalleryComponents(gallery(a.img));
    m = await ch.send({ components: [...(pingue ? [text(pingue)] : []), c], flags: V2 }).catch(() => null);
  } else m = await ch.send({ content: `${pingue}\n${corpo}${a.img ? `\n${a.img}` : ''}`.trim() }).catch(() => null);
  a.msgId = m?.id || null; a.ultima = Date.now(); db.save();
  return !!m;
}

const sortScreen = (g) => {
  const todos = Object.entries(g.fe.sorteios), ativos = todos.filter(([, s]) => !s.fim);
  const parts = todos.reduce((n, [, s]) => n + s.part.length, 0);
  return [
    box(g.cor, '### <:star:1563238177651564665> Central de Sorteios', 'Crie sorteios em segundos e acompanhe tudo por aqui. O ganhador é escolhido automaticamente quando o tempo acaba.',
      `<:raio_StorM:1541900278134214799> **Ativos:** ${ativos.length}\n<:check:1563238050551701596> **Finalizados:** ${todos.length - ativos.length}\n<:users:1564732323809861843> **Participações:** ${parts}`,
      ativos.length ? `⏱️ **Em andamento**\n${ativos.map(([, s]) => `• **${s.premio}** — termina <t:${Math.floor(s.ate / 1000)}:R> (${s.part.length} part.)`).join('\n')}` : '⏱️ **Em andamento**\nNenhum sorteio no momento. Clique em *Criar Sorteio* para começar.'),
    row(btn('fe:s_novo', 'Criar Sorteio', OK, '<:star:1563238177651564665>'), btn('fe:s_ger', 'Gerenciar', S, '<:configbot:1540717796332273736>')),
    VOLTAR,
  ];
};
const sortMsg = (g, id, s) => {
  const c = new ContainerBuilder().setAccentColor(g.cor).addTextDisplayComponents(
    text(`## <:star:1563238177651564665> ${s.premio}`),
    text(s.fim ? `**Encerrado.**\n**Ganhador(es):** ${s.vencedores.length ? s.vencedores.map((u) => `<@${u}>`).join(', ') : 'ninguém participou'}` : `Termina <t:${Math.floor(s.ate / 1000)}:R>\n**Ganhadores:** ${s.n}`),
    text(`<:users:1564732323809861843> **Participantes:** ${s.part.length}`));
  if (!s.fim) c.addActionRowComponents(row(btn(`fe:sj:${id}`, 'Participar', P, '<:star:1563238177651564665>')));
  return [c];
};
async function finalizar(guild, id) {
  const g = db.G(guild.id), s = g.fe.sorteios[id];
  if (!s || s.fim) return;
  s.fim = true;
  const pool = [...s.part]; s.vencedores = [];
  while (pool.length && s.vencedores.length < s.n) s.vencedores.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  db.save();
  const ch = await canalTexto(guild, s.canal);
  const m = ch && await ch.messages.fetch(s.msgId).catch(() => null);
  await m?.edit({ components: sortMsg(g, id, s), flags: V2 }).catch(() => {});
  await ch?.send({ components: [text(s.vencedores.length ? `<:star:1563238177651564665> Parabéns ${s.vencedores.map((u) => `<@${u}>`).join(', ')}! Vocês ganharam **${s.premio}**.` : `<:triste:1462718880571986015> O sorteio de **${s.premio}** acabou sem participantes.`)], flags: V2 }).catch(() => {});
}

const authScreen = (g) => {
  const a = g.fe.auth;
  return [
    box(g.cor, '### <:cadeadoaberto:1545686403428392971> Auth — Configurações',
      `**Cargo de verificado:** ${a.cargo ? `<@&${a.cargo}>` : 'não definido'}\n**Canal de verificação:** ${a.canal ? `<#${a.canal}>` : 'não definido'}\n**Canal de logs (privado):** ${a.logs ? `<#${a.logs}>` : 'não definido'}\n**Exigir verificação pra comprar:** ${a.exigir ? 'ligado' : 'desligado'}\n**Antiburla (bloqueia contas com menos de 3 dias):** ${a.antiburla ? 'ligado' : 'desligado'}\n**Formato do painel:** ${a.v2 ? 'caixa (Components V2)' : 'normal'}\n**Verificados:** ${a.verificados.length}`),
    roleSel('fe:auth_cargo', 'Escolher cargo verificado', { max: 1 }),
    chanSel('fe:auth_canal', 'Escolher canal de verificação'),
    chanSel('fe:auth_logs', 'Escolher canal de logs (privado)'),
    row(btn('fe:auth_exigir', `Exigir p/ comprar: ${a.exigir ? 'ligado' : 'desligado'}`, a.exigir ? OK : S, a.exigir ? '<:checkverde:1564732303345852426>' : '<:wrong:1564732293812330678>'), btn('fe:auth_anti', `Antiburla: ${a.antiburla ? 'ligado' : 'desligado'}`, a.antiburla ? OK : S, '<:security:1548357878807789650>')),
    row(btn('fe:auth_txt', 'Textos do painel', S, '<:lapis:1545532499768123392>'), btn('fe:auth_blq', 'Mensagem de bloqueio', S, '<:lock:1563238033418096802>'), btn('fe:auth_vis', 'Cor, banner e botão', S, '<:design:1535029830372819057>')),
    row(btn('fe:auth_fmt', `Formato: ${a.v2 ? 'caixa' : 'normal'}`, S, '<:configbot:1540717796332273736>'), btn('fe:auth_pub', 'Publicar painel', P, '<:aviso_Storm:1465867530403840031>'), btn('hub:main', 'Voltar', S, '<:play:1537899434787078286>')),
  ];
};
const authPainel = (g) => {
  const a = g.fe.auth;
  const b = btn('fe:auth_ok', a.botao || 'Verificar', OK, '<:checkverde:1564732303345852426>');
  if (!a.v2) return { content: `**${a.titulo}**\n${a.desc}`, components: [row(b)] };
  const c = new ContainerBuilder().setAccentColor(cor(g, a.cor));
  if (a.banner) c.addMediaGalleryComponents(gallery(a.banner));
  c.addTextDisplayComponents(text(`## ${a.titulo}`), text(a.desc)).addActionRowComponents(row(b));
  return { components: [c], flags: V2 };
};

const repostScreen = (g) => {
  const r = g.fe.repost;
  if (r.dia !== hoje()) { r.dia = hoje(); r.manualHoje = 0; }
  return [
    box(g.cor, '### <:text:1564732295749828728> Painel de Repostagem de Anúncios',
      `**Repostagem automática:** ${r.auto ? '<:5251onlinestatus:1495920321872527440> Ativada' : '<:ponto_branco:1537622666289352828> Desativada'}\n**Horário configurado:** ${r.hora || 'não definido'}\n**Repostagem manual hoje:** <:check:1563238050551701596> ${r.manualHoje}/2 usadas, ${r.manualHoje >= 2 ? 'indisponível' : 'disponível'}`,
      'A repostagem apaga e reenvia o anúncio de cada produto que já tem um anúncio ativo, útil pra atualizar anúncios desatualizados.'),
    row(btn('fe:r_hora', 'Definir Horário', S, '<:clock:1555260447828213842>'), btn('fe:r_auto', r.auto ? 'Desativar Automática' : 'Ativar Automática', r.auto ? NO : S, '<a:greenfallens:1540170448392822891>')),
    row(btn('fe:repostagem', 'Atualizar Painel', S, '<a:greenfallens:1540170448392822891>')),
    row(btn('fe:r_agora', 'Repostar Agora', OK, '<a:greenfallens:1540170448392822891>')),
    VOLTAR,
  ];
};
async function repostarTodos(guild) {
  const g = db.G(guild.id);
  let ativos = 0, ok = 0, sem = 0;
  for (const [pid, p] of Object.entries(g.produtos)) {
    if (!p.anuncio) { sem++; continue; }
    ativos++;
    if (await repostar(guild, pid)) ok++;
  }
  return box(g.cor, '### <:checkverde:1564732303345852426> Repostagem concluída', `**Produtos com anúncio ativo:** ${ativos}\n**Repostados com sucesso:** ${ok}\n**Sem anúncio (ignorados):** ${sem}`);
}

function validarDiv(g, titulo, msg) {
  const e = [];
  if (!titulo || titulo.length > 80) e.push('O título deve ter até 80 caracteres.');
  if (msg.length < 30 || msg.length > 1500) e.push('A mensagem deve ter entre 30 e 1500 caracteres.');
  if (msg.trim().split(/\s+/).length < 5) e.push('A mensagem precisa de pelo menos 5 palavras.');
  if (/(https?:\/\/|www\.|discord\.gg|discord\.com\/invite|\b[\w-]+\.(com|net|gg|io|me|xyz|br)\b)/i.test(`${titulo} ${msg}`)) e.push('Links, domínios e convites não são permitidos.');
  if (/(@everyone|@here|<@&?\d+>|(^|\s)@\w+)/i.test(`${titulo} ${msg}`)) e.push('Menções a pessoas, cargos e perfis externos não são permitidas.');
  if (/(telegram|whatsapp|t\.me|wa\.me)/i.test(`${titulo} ${msg}`)) e.push('Telegram e WhatsApp não são permitidos.');
  const h = g.fe.div.historico, h1 = hashTxt(msg);
  if (h.some((x) => x.hash === h1 && Date.now() - x.ts < 30 * 86400000)) e.push('Esse mesmo texto não pode ser reenviado em 30 dias.');
  if (h.some((x) => Date.now() - x.ts < 86400000)) e.push('Limite: 1 envio por dia.');
  if (h.filter((x) => Date.now() - x.ts < 7 * 86400000).length >= 2) e.push('Limite: 2 envios por semana.');
  return e;
}
const divScreen = (g) => {
  const semana = g.fe.div.historico.filter((x) => Date.now() - x.ts < 7 * 86400000).length;
  return [
    box(g.cor, '### <:anu_vent:1149068985074196490> Painel de Divulgação', 'Aqui você avisa seus membros por DM sobre promoções e novidades **do seu servidor**.',
      `**Envios:** usados ${semana}/2 na semana.`,
      '**Requisitos**\n• Título de até 80 caracteres\n• Mensagem de 30 a 1500 caracteres (mínimo de 5 palavras)\n• Limite de 1 por dia e 2 por semana\n• O mesmo texto não pode ser reenviado em 30 dias',
      '**<:check:1563238050551701596> Pode:** promoções, descontos e cupons; produtos e serviços novos; eventos, sorteios e novidades do servidor.\n**<:wrong:1564732293812330678> Não pode:** links, domínios e convites; divulgar outros servidores; Telegram/WhatsApp; @everyone/@here e menções; golpes ou conteúdo ilegal.',
      '**Como funciona**\n1. Escreva a divulgação. 2. Veja a prévia e a validação. 3. Escolha o **cargo** que vai receber (só quem tem o cargo recebe a DM). 4. Confirme.', footer()),
    row(btn('fe:d_novo', 'Nova divulgação', OK, '<:livroabertocapa:1545640537657311302>'), btn('fe:d_val', 'Validar texto', S, '<:lupa:1548357823199707276>'), btn('fe:d_hist', 'Meus envios', S, '<:livroabertocapa:1545640537657311302>')),
    VOLTAR,
  ];
};
const previaDiv = (g, d, erros) => [
  box(erros.length ? 0xed4245 : g.cor, erros.length ? '### <:negativo:1456887407499808848> Mensagem bloqueada' : '### <:olho:1544767648192008293> Prévia da divulgação', erros.length ? erros.map((x) => `• ${x}`).join('\n') : `**${d.titulo}**\n${d.msg}`, erros.length ? 'Seu texto foi guardado: use **Editar texto** para corrigir sem digitar tudo de novo.' : (d.cargo ? `**Destinatários:** membros com <@&${d.cargo}>` : 'Escolha o cargo que vai receber a DM.')),
  ...(erros.length ? [row(btn('fe:d_novo', 'Editar texto', P, '<:lapis:1545532499768123392>'), btn('fe:divulgacao', 'Voltar ao painel', S, '<:play:1537899434787078286>'))]
    : [roleSel('fe:d_cargo', 'Cargo que vai receber', { max: 1 }), row(btn('fe:d_send', 'Enviar agora', OK, '<:anu_vent:1149068985074196490>').setDisabled(!d.cargo), btn('fe:divulgacao', 'Cancelar', S, '<:wrong:1564732293812330678>'))]),
];

const EXTRAS = [
  ['asb', 'Anti-selfbot', 'Canal-isca que pega selfbots e contas comprometidas', '<:shield:1564719054151876688>'],
  ['sep', 'Separador de login', 'Painel que separa logins colados em lote', '<:chave:1371627694038712482>'],
  ['totp', 'Gerador 2FA', 'Painel que gera o código de verificação a partir da chave', '<:wand:1563238161700757724>'],
  ['sug', 'Sugestões', 'Canal onde cada mensagem vira uma sugestão votável', '<:lampada:1547031496777408582>'],
  ['bloq', 'Bloqueio de mensagens', 'Apaga, muita e registra termos proibidos (com variações)', '<:negativo:1456887407499808848>'],
  ['revenda', 'Revenda de bot', 'Venda bots alugados e acompanhe o seu saldo', '<:MALETA:1569747283522883634>'],
  ['renovar', 'Renovar bot (comprar key)', 'Key de renovação do bot', '<a:greenfallens:1540170448392822891>'],
];
const extrasScreen = (g) => [box(g.cor, '### <:raio_StorM:1541900278134214799> Extras', 'Recursos opcionais para quem quiser usar'), menu('fe:ex', 'Escolha um recurso', EXTRAS), VOLTAR];

const asbScreen = (g) => {
  const a = g.fe.asb;
  return [
    box(g.cor, '### <:shield:1564719054151876688> Anti-Selfbot', 'Canal isca que apaga mensagens e pune selfbots e contas comprometidas.',
      `**Status:** ${a.ativo ? '<:5251onlinestatus:1495920321872527440> Ativado' : '<:ponto_branco:1537622666289352828> Desativado'}\n**Canal:** ${a.canal ? `<#${a.canal}>` : '`Não definido`'}\n**Punição:** ${{ apagar: 'Só apagar a mensagem', kick: 'Expulsar', ban: 'Banir' }[a.punicao]}`,
      '• Toda mensagem enviada no canal é apagada\n• Quem enviar link, imagem ou arquivo recebe a punição escolhida\n• Quem tem *Gerenciar Mensagens* é ignorado\n*Dica: deixe o canal visível para todos e publique o aviso.*'),
    chanSel('fe:asb_ch', 'Selecione o canal de proteção'),
    menu('fe:asb_pun', 'Punição', [['apagar', 'Só apagar a mensagem', 'Sem punir o membro', '<:vassoura:1545664452588998736>'], ['kick', 'Expulsar', '', '👢'], ['ban', 'Banir', '', '<:config:1564719052042014790>']]),
    row(btn('fe:asb_tog', a.ativo ? 'Desativar' : 'Ativar', a.ativo ? S : OK), btn('fe:asb_aviso', 'Publicar aviso', S, '<:aviso_Storm:1465867530403840031>'), VOLTA_EX),
  ];
};
const bloqScreen = (g) => {
  const b = g.fe.bloq;
  return [
    box(g.cor, '### <:negativo:1456887407499808848> Bloqueio de mensagens', 'Apaga mensagens com termos proibidos — mesmo com variações (acentos, números no lugar de letras, pontos e espaços).',
      `**Status:** ${b.ativo ? '<:5251onlinestatus:1495920321872527440> Ativado' : '<:ponto_branco:1537622666289352828> Desativado'}\n**Punição:** ${b.punicao === 'timeout' ? 'Apagar + castigo de 10 min' : 'Só apagar'}\n**Termos (${b.termos.length}):** ${b.termos.slice(0, 15).map((t) => `\`${t}\``).join(' ') || '—'}`, '*Use termos com 4+ letras para evitar falsos positivos.*'),
    row(btn('fe:bq_tog', b.ativo ? 'Desativar' : 'Ativar', b.ativo ? S : OK), btn('fe:bq_add', 'Adicionar termos', S, '<:MAIS:1531358597009637546>'), btn('fe:bq_pun', b.punicao === 'timeout' ? 'Punição: castigo' : 'Punição: só apagar', S, '⏱️')),
    b.termos.length ? menu('fe:bq_rem', 'Remover termos', b.termos.slice(0, 25).map((t) => [t, t]), { min: 1, max: Math.min(25, b.termos.length) }) : null,
    row(VOLTA_EX),
  ].filter(Boolean);
};
const sugScreen = (g) => [
  box(g.cor, '### <:lampada:1547031496777408582> Sugestões', `Cada mensagem enviada no canal vira uma sugestão com votação e aprovação.\n**Canal:** ${g.fe.sug.canal ? `<#${g.fe.sug.canal}>` : '`Não definido`'}`),
  chanSel('fe:sug_ch', 'Selecione o canal de sugestões'), row(VOLTA_EX),
];
const sugComps = (g, e, status) => {
  const c = new ContainerBuilder().setAccentColor(status === 'ok' ? 0x57f287 : status === 'no' ? 0xed4245 : g.cor)
    .addTextDisplayComponents(text(`### <:lampada:1547031496777408582> Sugestão${status === 'ok' ? ' — <:checkverde:1564732303345852426> Aprovada' : status === 'no' ? ' — <:wrong:1564732293812330678> Reprovada' : ''}`), text(`**De:** <@${e.autor}>\n${e.txt}`));
  if (!status) {
    c.addActionRowComponents(
      row(btn(`fe:sug_v:up`, `<:ba_like:1545962292464848969> ${e.up.length}`, S), btn(`fe:sug_v:down`, `<:ba_deslike:1545962303957106789> ${e.down.length}`, S)),
      row(btn('fe:sug_a:ok', 'Aprovar', OK, '<:checkverde:1564732303345852426>'), btn('fe:sug_a:no', 'Reprovar', NO, '<:wrong:1564732293812330678>')),
    );
  }
  return [c];
};

function painelPub(titulo, desc, id, label, emoji) {
  const c = new ContainerBuilder().setAccentColor(0x2b2d31)
    .addTextDisplayComponents(text(`## ${titulo}`), text(desc))
    .addActionRowComponents(row(btn(id, label, P, emoji)));
  return { components: [c], flags: V2 };
}

function totp(secret) {
  const base32 = secret.replace(/\s/g, '').toUpperCase();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of base32) {
    const val = alphabet.indexOf(c);
    if (val === -1) throw new Error('invalid');
    bits += val.toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24 | (hmac[offset + 1] & 0xff) << 16 | (hmac[offset + 2] & 0xff) << 8 | (hmac[offset + 3] & 0xff)) % 1e6;
  return code.toString().padStart(6, '0');
}

async function feAbrir(i, tool) {
  const g = db.G(i.guildId);
  if (tool === 'automensagens') return show(i, autoScreen(g));
  if (tool === 'sorteios') return show(i, sortScreen(g));
  if (tool === 'auth') return show(i, authScreen(g));
  if (tool === 'repostagem') return show(i, repostScreen(g));
  if (tool === 'divulgacao') return show(i, divScreen(g));
  if (tool === 'extras') return show(i, extrasScreen(g));
  if (tool === 'solicitar') return reply(i, [text('Selecione o canal para o painel de solicitação'), chanSel('fe:sol_ch', 'Canal')]);
}

async function feHandle(i, a, r) {
  const g = db.G(i.guildId), fe = g.fe;
  switch (a) {
    case 'auto': return show(i, autoScreen(g));
    case 'a_novo': return i.showModal(modal('fe:a_m', 'Nova Automensagem', [
      ['msg', 'Mensagem', { long: true, max: 1500 }], ['min', 'Intervalo (minutos)', { value: '60', max: 4 }],
      ['canal', 'ID do canal', { ph: '123456789012345678' }], ['cargo', 'ID do cargo (opcional)', { req: false }],
      ['img', 'URL da imagem (opcional)', { req: false }]]));
    case 'a_m': {
      const id = uid();
      fe.auto[id] = {
        msg: i.fields.getTextInputValue('msg'), min: Math.max(1, parseInt(i.fields.getTextInputValue('min')) || 60),
        canal: i.fields.getTextInputValue('canal').trim(), cargo: i.fields.getTextInputValue('cargo').trim() || null,
        img: i.fields.getTextInputValue('img').trim() || null, v2: true, ativa: true, ultima: 0, msgId: null,
      };
      db.save(); return show(i, autoScreen(g));
    }
    case 'a_ger': {
      const id = i.values[0], a = fe.auto[id];
      if (!a) return note(i, '<:wrong:1564732293812330678> Automensagem não encontrada.');
      return show(i, [box(g.cor, '### Gerenciar Automensagem', `**Canal:** <#${a.canal}>\n**Intervalo:** ${a.min} min\n**Status:** ${a.ativa ? 'ativa' : 'pausada'}\n**Mensagem:**\n${a.msg.slice(0, 500)}`),
        row(btn(`fe:a_tog:${id}`, a.ativa ? 'Pausar' : 'Ativar', a.ativa ? S : OK), btn(`fe:a_del:${id}`, 'Excluir', NO, '<:lixeiraxmark:1545530370001469560>'), btn('fe:auto', 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 'a_tog': { const a = fe.auto[r[0]]; if (a) { a.ativa = !a.ativa; db.save(); } return show(i, autoScreen(g)); }
    case 'a_del': delete fe.auto[r[0]]; db.save(); return show(i, autoScreen(g));
    case 'a_stop': Object.values(fe.auto).forEach((a) => { a.ativa = false; }); db.save(); return show(i, autoScreen(g));

    case 'sorteios': return show(i, sortScreen(g));
    case 's_novo': return i.showModal(modal('fe:s_m', 'Criar Sorteio', [
      ['premio', 'Prêmio', { max: 100 }], ['n', 'Número de ganhadores', { value: '1', max: 2 }],
      ['dur', 'Duração (ex: 1h, 30m, 2d)', { value: '1h', max: 10 }], ['canal', 'ID do canal', { ph: '123456789012345678' }]]));
    case 's_m': {
      const dur = parseDur(i.fields.getTextInputValue('dur'));
      if (!dur) return note(i, '<:wrong:1564732293812330678> Duração inválida. Use 30m, 1h, 2d etc.');
      const id = uid();
      const s = { premio: i.fields.getTextInputValue('premio'), n: Math.max(1, parseInt(i.fields.getTextInputValue('n')) || 1), ate: Date.now() + dur, canal: i.fields.getTextInputValue('canal').trim(), part: [], fim: false, vencedores: [], msgId: null };
      const ch = await canalTexto(i.guild, s.canal);
      if (!ch) return note(i, '<:wrong:1564732293812330678> Canal inválido.');
      const m = await ch.send({ components: sortMsg(g, id, s), flags: V2 });
      s.msgId = m.id; fe.sorteios[id] = s; db.save();
      return note(i, `<:checkverde:1564732303345852426> Sorteio criado em <#${ch.id}>.`);
    }
    case 's_ger': {
      const ativos = Object.entries(fe.sorteios).filter(([, s]) => !s.fim);
      if (!ativos.length) return note(i, '<:alert:1475507830932115486> Nenhum sorteio ativo.');
      return show(i, [text('Escolha o sorteio para **encerrar agora**.'), menu('fe:s_fim', 'Sorteio', ativos.slice(0, 25).map(([id, s]) => [id, s.premio, `${s.part.length} participante(s)`, '<:star:1563238177651564665>'])), row(btn('fe:sorteios', 'Voltar', S, '<:play:1537899434787078286>'))]);
    }
    case 's_fim': await finalizar(i.guild, i.values[0]); return show(i, sortScreen(g));
    case 'sj': {
      const s = fe.sorteios[r[0]];
      if (!s || s.fim) return note(i, '<:alert:1475507830932115486> Sorteio não encontrado ou já encerrado.');
      if (s.part.includes(i.user.id)) return note(i, '<:checkverde:1564732303345852426> Você já está participando!');
      s.part.push(i.user.id); db.save();
      const ch = await canalTexto(i.guild, s.canal);
      const m = ch && await ch.messages.fetch(s.msgId).catch(() => null);
      await m?.edit({ components: sortMsg(g, r[0], s), flags: V2 }).catch(() => {});
      return note(i, '<:star:1563238177651564665> Você entrou no sorteio!');
    }

    case 'auth_cargo': fe.auth.cargo = i.roles.first()?.id || null; db.save(); return show(i, authScreen(g));
    case 'auth_canal': fe.auth.canal = i.channels.first().id; db.save(); return show(i, authScreen(g));
    case 'auth_logs': fe.auth.logs = i.channels.first().id; db.save(); return show(i, authScreen(g));
    case 'auth_exigir': fe.auth.exigir = !fe.auth.exigir; db.save(); return show(i, authScreen(g));
    case 'auth_anti': fe.auth.antiburla = !fe.auth.antiburla; db.save(); return show(i, authScreen(g));
    case 'auth_fmt': fe.auth.v2 = !fe.auth.v2; db.save(); return show(i, authScreen(g));
    case 'auth_txt': return i.showModal(modal('fe:auth_txt_m', 'Textos do painel', [['t', 'Título', { value: fe.auth.titulo, max: 80 }], ['d', 'Descrição', { long: true, value: fe.auth.desc, max: 1000 }]]));
    case 'auth_txt_m': fe.auth.titulo = i.fields.getTextInputValue('t'); fe.auth.desc = i.fields.getTextInputValue('d'); db.save(); return show(i, authScreen(g));
    case 'auth_blq': return i.showModal(modal('fe:auth_blq_m', 'Mensagem de bloqueio', [['m', 'Mensagem', { long: true, value: fe.auth.bloqueio, max: 500 }]]));
    case 'auth_blq_m': fe.auth.bloqueio = i.fields.getTextInputValue('m'); db.save(); return show(i, authScreen(g));
    case 'auth_vis': return i.showModal(modal('fe:auth_vis_m', 'Cor, banner e botão', [['cor', 'Cor (hex)', { req: false, value: fe.auth.cor }], ['banner', 'Banner (URL)', { req: false, value: fe.auth.banner }], ['botao', 'Texto do botão', { value: fe.auth.botao, max: 40 }]]));
    case 'auth_vis_m': fe.auth.cor = i.fields.getTextInputValue('cor'); fe.auth.banner = i.fields.getTextInputValue('banner'); fe.auth.botao = i.fields.getTextInputValue('botao'); db.save(); return show(i, authScreen(g));
    case 'auth_pub': {
      const ch = fe.auth.canal && await canalTexto(i.guild, fe.auth.canal);
      if (!ch || !fe.auth.cargo) return note(i, '<:alert:1475507830932115486> Defina o cargo de verificado e o canal de verificação antes.');
      const m = await ch.send(authPainel(g)).catch(() => null);
      return note(i, m ? `<:checkverde:1564732303345852426> Painel publicado em <#${ch.id}>.` : '<:wrong:1564732293812330678> Não consegui publicar nesse canal.');
    }
    case 'auth_ok': {
      const au = fe.auth;
      if (!au.cargo) return note(i, '<:alert:1475507830932115486> A verificação ainda não foi configurada.');
      if (i.member.roles.cache.has(au.cargo)) return note(i, '<:checkverde:1564732303345852426> Você já está verificado.');
      if (au.antiburla && Date.now() - i.user.createdTimestamp < 3 * 86400000) return note(i, '<:negativo:1456887407499808848> Sua conta é muito recente para se verificar. Tente novamente em alguns dias.');
      await i.member.roles.add(au.cargo).catch(() => {});
      if (!au.verificados.includes(i.user.id)) au.verificados.push(i.user.id);
      db.save();
      const lc = au.logs && await canalTexto(i.guild, au.logs);
      lc?.send({ components: [box(g.cor, '### <:checkverde:1564732303345852426> Membro verificado', `<@${i.user.id}> (${i.user.tag})`)], flags: V2 }).catch(() => {});
      return note(i, '<:checkverde:1564732303345852426> Verificação concluída!');
    }

    case 'r_hora': return i.showModal(modal('fe:r_hora_m', 'Horário da repostagem', [['h', 'Horário (HH:MM, horário de Brasília)', { value: fe.repost.hora, ph: '14:30', max: 5 }]]));
    case 'r_hora_m': { const h = i.fields.getTextInputValue('h').trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h)) return note(i, '<:wrong:1564732293812330678> Use o formato HH:MM, ex: 14:30.'); fe.repost.hora = h; db.save(); return show(i, repostScreen(g)); }
    case 'r_auto': if (!fe.repost.hora) return note(i, '<:alert:1475507830932115486> Defina o horário primeiro.'); fe.repost.auto = !fe.repost.auto; db.save(); return show(i, repostScreen(g));
    case 'r_agora': {
      if (fe.repost.manualHoje >= 2) return note(i, '<:alert:1475507830932115486> Você já usou as 2 repostagens manuais de hoje.');
      fe.repost.manualHoje++; db.save();
      await i.deferReply({ flags: 64 });
      const res = await repostarTodos(i.guild);
      return i.editReply({ components: [res], flags: V2 });
    }
    case 'repostagem': return show(i, repostScreen(g));

    case 'd_novo': case 'd_val': {
      const d = rascunhos.get(i.user.id) || {};
      return i.showModal(modal(a === 'd_val' ? 'fe:d_val_m' : 'fe:d_m', a === 'd_val' ? 'Validar texto' : (d.titulo ? 'Editar divulgação' : 'Escrever divulgação'), [['t', 'Título da divulgação', { value: d.titulo, ph: 'Ex: Promoção de fim de mês', max: 80 }], ['m', 'Mensagem (só novidades do seu servidor)', { long: true, value: d.msg, ph: 'Promoções, produtos novos, eventos. Links e convites são bloqueados.', max: 1500 }]]));
    }
    case 'd_m': case 'd_val_m': {
      const d = { titulo: i.fields.getTextInputValue('t').trim(), msg: i.fields.getTextInputValue('m').trim(), cargo: null };
      rascunhos.set(i.user.id, d);
      const erros = validarDiv(g, d.titulo, d.msg);
      if (a === 'd_val_m') return reply(i, [box(erros.length ? 0xed4245 : 0x57f287, erros.length ? '### <:negativo:1456887407499808848> Texto não passou' : '### <:checkverde:1564732303345852426> Texto válido', erros.length ? erros.map((x) => `• ${x}`).join('\n') : 'Pode seguir para o envio.')]);
      return show(i, previaDiv(g, d, erros));
    }
    case 'd_cargo': { const d = rascunhos.get(i.user.id); if (!d) return note(i, '<:alert:1475507830932115486> Rascunho não encontrado.'); d.cargo = i.roles.first()?.id; return show(i, previaDiv(g, d, [])); }
    case 'd_send': {
      const d = rascunhos.get(i.user.id);
      if (!d?.cargo) return note(i, '<:alert:1475507830932115486> Escolha o cargo destinatário.');
      const erros = validarDiv(g, d.titulo, d.msg);
      if (erros.length) return show(i, previaDiv(g, d, erros));
      await i.update({ components: [text('<:clock:1564732322765607093> Enviando as DMs... isso pode levar alguns minutos (envio espaçado para evitar bloqueios do Discord).')], flags: V2 });
      await i.guild.members.fetch().catch(() => {});
      const alvo = [...(i.guild.roles.cache.get(d.cargo)?.members.values() || [])].filter((m) => !m.user.bot).slice(0, 500);
      let ok = 0, falha = 0;
      for (const m of alvo) {
        const sent = await m.send(`<:anu_vent:1149068985074196490> **${d.titulo}**\n${d.msg}\n\n-# Você recebeu esta mensagem por ter o cargo @${i.guild.roles.cache.get(d.cargo).name} em ${i.guild.name}.`).then(() => true).catch(() => false);
        sent ? ok++ : falha++; await sleep(1500);
      }
      fe.div.historico.push({ ts: Date.now(), hash: hashTxt(d.msg), titulo: d.titulo, ok, falha }); db.save(); rascunhos.delete(i.user.id);
      return i.editReply({ components: [box(g.cor, '### <:checkverde:1564732303345852426> Divulgação enviada', `**Entregues:** ${ok}\n**Falharam (DM fechada):** ${falha}`), VOLTAR], flags: V2 });
    }
    case 'd_hist': return reply(i, [box(g.cor, '### <:livroabertocapa:1545640537657311302> Meus envios', fe.div.historico.length ? fe.div.historico.slice(-10).reverse().map((x) => `• <t:${Math.floor(x.ts / 1000)}:d> — **${x.titulo}** (${x.ok} ok / ${x.falha} falhas)`).join('\n') : 'Nenhum envio ainda.')]);
    case 'divulgacao': return show(i, divScreen(g));

    case 'extras': return show(i, extrasScreen(g));
    case 'ex': {
      const v = i.values[0];
      if (v === 'asb') return show(i, asbScreen(g));
      if (v === 'bloq') return show(i, bloqScreen(g));
      if (v === 'sug') return show(i, sugScreen(g));
      if (v === 'sep') return reply(i, [text('Selecione o canal para o painel'), chanSel('fe:sep_ch', 'Canal')]);
      if (v === 'totp') return reply(i, [text('Selecione o canal para o painel'), chanSel('fe:totp_ch', 'Canal')]);
      if (v === 'revenda' || v === 'renovar') return note(i, '<a:alerta:1455210730386362520> Este recurso é exclusivo da plataforma original e não está disponível neste clone.');
      return;
    }

    case 'asb_ch': fe.asb.canal = i.channels.first().id; db.save(); return show(i, asbScreen(g));
    case 'asb_pun': fe.asb.punicao = i.values[0]; db.save(); return show(i, asbScreen(g));
    case 'asb_tog': if (!fe.asb.canal) return note(i, '<:alert:1475507830932115486> Defina o canal primeiro.'); fe.asb.ativo = !fe.asb.ativo; db.save(); return show(i, asbScreen(g));
    case 'asb_aviso': {
      const ch = fe.asb.canal && await canalTexto(i.guild, fe.asb.canal);
      if (!ch) return note(i, '<:alert:1475507830932115486> Defina o canal primeiro.');
      await ch.send({ components: [box(0xed4245, '### <:alert:1475507830932115486> Não escreva neste canal', 'Este canal é uma proteção contra contas comprometidas. **Qualquer mensagem aqui será apagada** e poderá resultar em punição.')], flags: V2 });
      return note(i, '<:checkverde:1564732303345852426> Aviso publicado.');
    }

    case 'bq_tog': fe.bloq.ativo = !fe.bloq.ativo; db.save(); return show(i, bloqScreen(g));
    case 'bq_pun': fe.bloq.punicao = fe.bloq.punicao === 'timeout' ? 'apagar' : 'timeout'; db.save(); return show(i, bloqScreen(g));
    case 'bq_add': return i.showModal(modal('fe:bq_m', 'Adicionar termos', [['t', 'Um termo por linha', { long: true, ph: 'palavra1\npalavra2' }]]));
    case 'bq_m': { for (const t of i.fields.getTextInputValue('t').split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean)) if (!fe.bloq.termos.includes(t)) fe.bloq.termos.push(t); db.save(); return show(i, bloqScreen(g)); }
    case 'bq_rem': fe.bloq.termos = fe.bloq.termos.filter((t) => !i.values.includes(t)); db.save(); return show(i, bloqScreen(g));

    case 'sug_ch': fe.sug.canal = i.channels.first().id; db.save(); return show(i, sugScreen(g));
    case 'sug_v': {
      const e = fe.sug.msgs[i.message.id];
      if (!e) return note(i, '<:alert:1475507830932115486> Sugestão não encontrada.');
      const alvo = r[0] === 'up' ? e.up : e.down, outro = r[0] === 'up' ? e.down : e.up;
      const k = alvo.indexOf(i.user.id); if (k >= 0) alvo.splice(k, 1); else { alvo.push(i.user.id); const o = outro.indexOf(i.user.id); if (o >= 0) outro.splice(o, 1); }
      db.save(); return i.update({ components: sugComps(g, e, null), flags: V2 });
    }
    case 'sug_a': {
      if (!canManage(i)) return note(i, '<:wrong:1564732293812330678> Só a equipe aprova ou reprova sugestões.');
      const e = fe.sug.msgs[i.message.id];
      if (!e) return note(i, '<:alert:1475507830932115486> Sugestão não encontrada.');
      e.status = r[0]; db.save();
      i.client.users.fetch(e.autor).then((u) => u.send(`Sua sugestão em **${i.guild.name}** foi ${r[0] === 'ok' ? '<:checkverde:1564732303345852426> aprovada' : '<:wrong:1564732293812330678> reprovada'}:\n> ${e.txt.slice(0, 300)}`)).catch(() => {});
      return i.update({ components: sugComps(g, e, r[0]), flags: V2 });
    }

    case 'sep_ch': {
      const m = await i.channels.first().send(painelPub('Separador de login', 'Cole seus logins (um por linha, no formato `login:senha`) e receba tudo separado, pronto pra copiar.', 'fe:sep_open', 'Separar logins', '<:chave:1371627694038712482>')).catch(() => null);
      return i.update({ components: [text(m ? '<:checkverde:1564732303345852426> Painel enviado.' : '<:wrong:1564732293812330678> Não consegui enviar nesse canal.')], flags: V2 });
    }
    case 'sep_open': return i.showModal(modal('fe:sep_m', 'Separador de login', [['l', 'Logins (um por linha)', { long: true, ph: 'email@exemplo.com:senha123', max: 4000 }]]));
    case 'sep_m': {
      const linhas = i.fields.getTextInputValue('l').split('\n').map((x) => x.trim()).filter(Boolean);
      const ok = [], ruim = [];
      for (const l of linhas) { const m = /^(.+?)\s*[:|;,\s]\s*(\S.*)$/.exec(l); m ? ok.push([m[1], m[2]]) : ruim.push(l); }
      const corpo = ok.slice(0, 30).map(([u, p], k) => `**${k + 1}.**\n\`\`\`\nLogin: ${u}\nSenha: ${p}\n\`\`\``).join('') || 'Nenhum login válido encontrado.';
      return reply(i, [box(g.cor, `### <:chave:1371627694038712482> ${ok.length} login(s) separados`, corpo.slice(0, 3500), ruim.length ? `*Linhas ignoradas: ${ruim.length}*` : '*Só você vê essa mensagem.*')]);
    }

    case 'totp_ch': {
      const m = await i.channels.first().send(painelPub('Gerador 2FA', 'Informe a chave 2FA da conta para gerar o código de verificação atual. A chave **não é salva**.', 'fe:totp_open', 'Gerar código', '<:wand:1563238161700757724>')).catch(() => null);
      return i.update({ components: [text(m ? '<:checkverde:1564732303345852426> Painel enviado.' : '<:wrong:1564732293812330678> Não consegui enviar nesse canal.')], flags: V2 });
    }
    case 'totp_open': return i.showModal(modal('fe:totp_m', 'Gerador 2FA', [['k', 'Chave 2FA (base32)', { ph: 'JBSW Y3DP EHPK 3PXP', max: 100 }]]));
    case 'totp_m': {
      try { const c = totp(i.fields.getTextInputValue('k')); const rest = 30 - (Math.floor(Date.now() / 1000) % 30); return note(i, `<:wand:1563238161700757724> Código: **\`${c}\`** — expira em ~${rest}s.`); }
      catch { return note(i, '<:wrong:1564732293812330678> Chave inválida. Use a chave em base32 (letras A-Z e números 2-7).'); }
    }

    case 'sol_ch': {
      const m = await i.channels.first().send(painelPub('Solicitar produto', 'Não encontrou o que procura? Peça aqui e a equipe analisa sua solicitação.', 'fe:sol_open', 'Solicitar produto', '<:text:1564732295749828728>')).catch(() => null);
      return i.update({ components: [text(m ? '<:checkverde:1564732303345852426> Painel enviado.' : '<:wrong:1564732293812330678> Não consegui enviar nesse canal.')], flags: V2 });
    }
    case 'sol_open': return i.showModal(modal('fe:sol_m', 'Solicitar produto', [['p', 'Produto desejado', { max: 100 }], ['d', 'Detalhes (opcional)', { long: true, req: false, max: 800 }]]));
    case 'sol_m': {
      const ch = g.canalSolic && await canalTexto(i.guild, g.canalSolic);
      if (!ch) return note(i, '<:alert:1475507830932115486> A loja ainda não definiu o canal de solicitações.');
      await ch.send({ components: [box(g.cor, '### <:text:1564732295749828728> Nova solicitação de produto', `**Cliente:** <@${i.user.id}>\n**Produto:** ${i.fields.getTextInputValue('p')}\n**Detalhes:** ${i.fields.getTextInputValue('d') || '—'}`, footer())], flags: V2 });
      return note(i, '<:checkverde:1564732303345852426> Solicitação enviada! A equipe vai analisar.');
    }
  }
}

async function feTick(client) {
  for (const gid of db.allGuildIds()) {
    const guild = client.guilds.cache.get(gid);
    if (!guild) continue;
    const g = db.G(gid);
    for (const [id, a] of Object.entries(g.fe.auto)) if (a.ativa && Date.now() - a.ultima >= a.min * 60000) await enviarAuto(guild, id);
    for (const [id, s] of Object.entries(g.fe.sorteios)) if (!s.fim && Date.now() >= s.ate) await finalizar(guild, id);
    const rp = g.fe.repost;
    const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo', hour12: false });
    if (rp.auto && rp.hora && agora === rp.hora && rp.ultimoAuto !== hoje()) { rp.ultimoAuto = hoje(); db.save(); await repostarTodos(guild); }
  }
}

function feEvents(client) {
  setInterval(() => feTick(client).catch((e) => console.error('[tick]', e)), 30000);
  client.on('messageCreate', async (m) => {
    if (!m.guild || m.author.bot) return;
    const g = db.G(m.guild.id), fe = g.fe;
    const staff = m.member?.permissions.has('ManageMessages') || m.member?.permissions.has('Administrator');
    if (fe.asb.ativo && fe.asb.canal === m.channelId && !staff) {
      await m.delete().catch(() => {});
      const sus = m.attachments.size > 0 || /https?:\/\//i.test(m.content);
      if (fe.asb.punicao !== 'apagar' && sus) { await (fe.asb.punicao === 'ban' ? m.member?.ban({ reason: 'Anti-selfbot' }) : m.member?.kick('Anti-selfbot')).catch(() => {}); }
      logTo(m.guild, 'sistema', [box(g.cor, '### <:shield:1564719054151876688> Anti-selfbot', `<@${m.author.id}> escreveu no canal-isca.${sus && fe.asb.punicao !== 'apagar' ? ' Punição aplicada.' : ''}`)]);
      return;
    }
    if (fe.sug.canal === m.channelId && m.content) {
      const e = { autor: m.author.id, txt: m.content.slice(0, 1500), up: [], down: [] };
      await m.delete().catch(() => {});
      const msg = await m.channel.send({ components: sugComps(g, e, null), flags: V2 }).catch(() => null);
      if (msg) { fe.sug.msgs[msg.id] = e; db.save(); }
      return;
    }
    if (fe.bloq.ativo && !staff && fe.bloq.termos.length && m.content) {
      const n = norm(m.content), hit = fe.bloq.termos.find((t) => n.includes(norm(t)));
      if (hit) {
        await m.delete().catch(() => {});
        if (fe.bloq.punicao === 'timeout') await m.member?.timeout(10 * 60000, 'Termo proibido').catch(() => {});
        logTo(m.guild, 'sistema', [box(g.cor, '### <:negativo:1456887407499808848> Mensagem bloqueada', `**Autor:** <@${m.author.id}>\n**Termo:** \`${hit}\`\n**Canal:** <#${m.channelId}>`)]);
      }
    }
  });
}

// ============================================================
// CLIENT + ROUTER
// ============================================================

async function xtraHandle(i, a, r) {
  const g = db.G(i.guildId);
  switch (a) {
    case 'rank_send': {
      const clientes = Object.entries(g.rankClientes || {}).sort((x, y) => y[1].total - x[1].total).slice(0, 10);
      const listaC = clientes.length ? clientes.map(([id, x], n) => `**${n + 1}.** <@${id}> — ${x.qtd} · ${money(x.total)}`).join('\n') : 'Nenhuma compra ainda.';
      await i.channel.send({ components: [box(g.cor, `### <a:trofeu:1444477454839189664> Ranking — ${i.guild.name}`, `**Clientes**\n${listaC}`, footer())], flags: V2 });
      return note(i, '<:checkverde:1564732303345852426> Ranking enviado neste canal.');
    }
    case 'rank_rc':
      g.rankClientes = {}; db.save();
      return note(i, '<:checkverde:1564732303345852426> Ranking de clientes resetado.');
    case 'rank_rp':
      g.rankProdutos = {}; db.save();
      return note(i, '<:checkverde:1564732303345852426> Ranking de produtos resetado.');
    case 'ld_close': {
      const ch = i.guild.channels.cache.get(r[0]);
      if (!ch) return note(i, '<:wrong:1564732293812330678> Canal não encontrado.');
      const st = g.lockdown[ch.id] || { clearOnClose: false };
      if (st.clearOnClose) {
        try {
          let bulk;
          do {
            bulk = await ch.messages.fetch({ limit: 100 });
            if (bulk.size) await ch.bulkDelete(bulk, true).catch(() => {});
          } while (bulk?.size >= 100);
        } catch {}
      }
      await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }).catch(() => {});
      await ch.send({ components: [text(`<:lock:1563238033418096802> Este canal foi fechado por <@${i.user.id}>.`)], flags: V2 }).catch(() => {});
      return note(i, `<:lock:1563238033418096802> Canal <#${ch.id}> fechado.`);
    }
    case 'ld_open': {
      const ch = i.guild.channels.cache.get(r[0]);
      if (!ch) return note(i, '<:wrong:1564732293812330678> Canal não encontrado.');
      await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }).catch(() => {});
      await ch.send({ components: [text(`<:unlock:1564719149844926505> Este canal foi aberto por <@${i.user.id}>.`)], flags: V2 }).catch(() => {});
      return note(i, `<:unlock:1564719149844926505> Canal <#${ch.id}> aberto.`);
    }
    case 'ld_clear': {
      const id = r[0];
      g.lockdown[id] ||= { clearOnClose: false };
      g.lockdown[id].clearOnClose = !g.lockdown[id].clearOnClose;
      db.save();
      return note(i, `Limpar ao fechar: **${g.lockdown[id].clearOnClose ? 'Ativado' : 'Desativado'}**. Use /lockdown de novo para ver o painel atualizado.`);
    }
    case 'saldo_add':
      return i.showModal(modal('xtra:m_sadd', 'Adicionar saldo', [['uid', 'ID do usuário', { max: 25 }], ['v', 'Valor', { ph: '10.00' }]]));
    case 'saldo_rem':
      return i.showModal(modal('xtra:m_srem', 'Remover saldo', [['uid', 'ID do usuário', { max: 25 }], ['v', 'Valor', { ph: '10.00' }]]));
    case 'm_sadd': {
      const id = i.fields.getTextInputValue('uid').trim();
      const v = parseValor(i.fields.getTextInputValue('v')) || 0;
      g.saldo.users[id] = (g.saldo.users[id] || 0) + v; db.save();
      return note(i, `<:checkverde:1564732303345852426> Saldo de <@${id}>: **${money(g.saldo.users[id])}**`);
    }
    case 'm_srem': {
      const id = i.fields.getTextInputValue('uid').trim();
      const v = parseValor(i.fields.getTextInputValue('v')) || 0;
      g.saldo.users[id] = Math.max(0, (g.saldo.users[id] || 0) - v); db.save();
      return note(i, `<:checkverde:1564732303345852426> Saldo de <@${id}>: **${money(g.saldo.users[id])}**`);
    }
    case 'saldo_cfg':
      return i.showModal(modal('xtra:m_scfg', 'Configurações do saldo', [
        ['min', 'Depósito mínimo', { value: String(g.saldo.min) }],
        ['max', 'Depósito máximo', { value: String(g.saldo.max) }],
        ['cd', 'Cooldown (segundos)', { value: String(g.saldo.cooldown) }],
      ]));
    case 'm_scfg': {
      g.saldo.min = parseValor(i.fields.getTextInputValue('min')) || 1;
      g.saldo.max = parseValor(i.fields.getTextInputValue('max')) || 5000;
      g.saldo.cooldown = Math.max(0, parseInt(i.fields.getTextInputValue('cd')) || 60);
      db.save();
      return note(i, '<:checkverde:1564732303345852426> Configurações de saldo salvas.');
    }
    case 'saldo_panel': {
      await i.channel.send({
        components: [box(g.cor, '### <:saco:1416639744191762535> Painel de Saldo', 'Consulte a equipe para adicionar saldo na loja.', `Depósitos de ${money(g.saldo.min)} a ${money(g.saldo.max)}.`, footer())],
        flags: V2,
      });
      return note(i, '<:checkverde:1564732303345852426> Painel enviado neste canal.');
    }
    case 'cond_add':
      return i.showModal(modal('xtra:m_cond', 'Nova condecoração', [
        ['cargo', 'ID do cargo', { max: 25 }],
        ['min', 'Valor mínimo gasto', { ph: '50.00' }],
      ]));
    case 'm_cond': {
      g.condecoracoes ||= [];
      const cargo = i.fields.getTextInputValue('cargo').trim();
      const min = parseValor(i.fields.getTextInputValue('min')) || 0;
      if (!i.guild.roles.cache.has(cargo)) return note(i, '<:wrong:1564732293812330678> Cargo inválido.');
      g.condecoracoes.push({ cargo, min });
      g.condecoracoes.sort((a, b) => a.min - b.min);
      db.save();
      return note(i, `<:checkverde:1564732303345852426> Condecoração <@&${cargo}> a partir de ${money(min)}.`);
    }
    case 'cond_clear':
      g.condecoracoes = []; db.save();
      return note(i, '<:checkverde:1564732303345852426> Condecorações limpas.');
  }
}


const mods = {
  hub: { handle: hubHandle, publico: [] },
  loja: { handle: lojaHandle, publico: lojaPublico },
  tk: { handle: tkHandle, publico: tkPublico, events: tkEvents },
  cfg: { handle: cfgHandle, events: cfgEvents },
  pay: { handle: payHandle, publico: payPublico, events: payEvents },
  seg: { handle: segHandle, events: segEvents },
  fe: { handle: feHandle, publico: fePublico, events: feEvents },
  xtra: { handle: xtraHandle, publico: [] },
};


// ============================================================
// SLASH COMMANDS (parte 1)
// ============================================================
async function handleSlash(i) {
  const g = db.G(i.guildId);
  const name = i.commandName;

  if (name === 'painel') {
    return i.reply({ components: hubMain(), flags: EPH | V2 });
  }

  if (name === 'atendimento') {
    return i.reply({ components: painelCfg(g), flags: EPH | V2 });
  }

  if (name === 'dashboard') {
    const top = Object.entries(g.produtos).slice(0, 5).map(([, p]) => p.titulo).join(', ') || '—';
    return i.reply({
      components: [box(g.cor, `### <:10845currency:1465867526985617463> Dashboard — ${i.guild.name}`,
        `**Vendas:** ${g.vendas.qtd}\n**Faturamento:** ${money(g.vendas.total)}\n**Produtos cadastrados:** ${Object.keys(g.produtos).length}\n**Tickets abertos:** ${Object.keys(g.tk.abertos).length}`,
        `**Produtos:** ${top}`, footer())],
      flags: EPH | V2,
    });
  }

  if (name === 'deletartickets') {
    const ids = Object.keys(g.tk.abertos);
    if (!ids.length) return i.reply({ content: '<:text:1564732295749828728> Nada pra fechar — não há nenhum ticket aberto no momento.', flags: EPH });
    await i.reply({ content: `<:clock:1564732322765607093> Encerrando **${ids.length}** ticket(s)...`, flags: EPH });
    for (const id of ids) {
      const ch = i.guild.channels.cache.get(id);
      if (ch) await fechar(ch, i.user.id);
      else { delete g.tk.abertos[id]; }
    }
    db.save();
    return i.editReply({ content: `<:checkverde:1564732303345852426> ${ids.length} ticket(s) encerrado(s).` });
  }

  if (name === 'repostar') {
    await i.deferReply({ flags: EPH });
    const res = await repostarTodos(i.guild);
    return i.editReply({ components: [res], flags: V2 });
  }

  if (name === 'clear_all') {
    if (!i.channel?.isTextBased()) return i.reply({ content: '<:wrong:1564732293812330678> Canal inválido.', flags: EPH });
    await i.reply({ content: '<:clock:1564732322765607093> Limpando o chat...', flags: EPH });
    let total = 0;
    try {
      while (true) {
        const msgs = await i.channel.messages.fetch({ limit: 100 });
        if (!msgs.size) break;
        const recent = msgs.filter((m) => Date.now() - m.createdTimestamp < 1209600000);
        if (recent.size) {
          await i.channel.bulkDelete(recent, true).catch(() => {});
          total += recent.size;
        }
        // apaga antigas uma a uma
        for (const m of msgs.filter((x) => !recent.has(x.id)).values()) {
          await m.delete().catch(() => {});
          total++;
        }
        if (msgs.size < 100) break;
      }
    } catch (e) {
      return i.editReply(`<:alert:1475507830932115486> Limpeza parcial (${total}). ${e.message}`);
    }
    return i.editReply(`<:checkverde:1564732303345852426> Chat limpo com sucesso! (${total} mensagens)`);
  }

  if (name === 'cargoall') {
    const role = i.options.getRole('cargo');
    if (!role) return i.reply({ content: '<:wrong:1564732293812330678> Cargo inválido.', flags: EPH });
    await i.deferReply({ flags: EPH });
    await i.guild.members.fetch().catch(() => {});
    let ok = 0, ja = 0, err = 0;
    for (const m of i.guild.members.cache.values()) {
      if (m.user.bot) continue;
      if (m.roles.cache.has(role.id)) { ja++; continue; }
      try { await m.roles.add(role); ok++; } catch { err++; }
    }
    return i.editReply({
      components: [box(g.cor, '### <:checkverde:1564732303345852426> Cargo adicionado',
        `**Cargo:** <@&${role.id}>\n**+ Adicionados:** ${ok}\n**Já possuíam:** ${ja}\n**Erros:** ${err}\n**Executado por:** <@${i.user.id}>`)],
      flags: V2,
    });
  }

  if (name === 'avisocliente') {
    const user = i.options.getUser('usuario');
    const msg = i.options.getString('mensagem');
    try {
      await user.send(`<:mail2:1563253223190438000> **Aviso de ${i.guild.name}**\n${msg}\n\n-# Enviado pela equipe.`);
      return i.reply({ content: `<:checkverde:1564732303345852426> Aviso enviado na DM de <@${user.id}>.`, flags: EPH });
    } catch {
      return i.reply({ content: `<:wrong:1564732293812330678> Não consegui enviar DM para <@${user.id}> (DM fechada).`, flags: EPH });
    }
  }

  if (name === 'compras') {
    const user = i.options.getUser('usuario');
    const lista = (g.pedidos || []).filter((p) => p.user === user.id).slice(-15).reverse();
    const rc = g.rankClientes[user.id] || { qtd: 0, total: 0 };
    const corpo = lista.length
      ? lista.map((p) => `• **${p.produto}** — ${money(p.valor)} · <t:${Math.floor(p.ts / 1000)}:d>`).join('\n')
      : 'Nenhum pedido registrado ainda.';
    return i.reply({
      components: [box(g.cor, '### <:livroabertocapa:1545640537657311302> Histórico de Compras',
        `**Cliente:** <@${user.id}>\n**Pedidos:** ${rc.qtd} · **Gasto:** ${money(rc.total)}`,
        corpo, footer())],
      flags: EPH | V2,
    });
  }

  if (name === 'anunciar') {
    const q = i.options.getString('produto').toLowerCase();
    const canal = i.options.getChannel('canal');
    const entry = Object.entries(g.produtos).find(([id, p]) => id === q || p.titulo.toLowerCase().includes(q));
    if (!entry) return i.reply({ content: '<:wrong:1564732293812330678> Produto não encontrado. Use o ID ou parte do título.', flags: EPH });
    if (!Object.keys(entry[1].variantes).length) return i.reply({ content: '<:alert:1475507830932115486> Crie ao menos uma variante antes de anunciar.', flags: EPH });
    const msg = await postar(i.guild, entry[0], canal.id);
    if (!msg) return i.reply({ content: '<:wrong:1564732293812330678> Não consegui postar nesse canal.', flags: EPH });
    return i.reply({ content: `<:checkverde:1564732303345852426> Anúncio de **${entry[1].titulo}** postado em <#${canal.id}>.`, flags: EPH });
  }

  if (name === 'criarcupom') {
    const codigo = i.options.getString('codigo').trim().toUpperCase().replace(/\s/g, '');
    const pct = Math.min(100, Math.max(1, i.options.getInteger('desconto') || 0));
    const max = i.options.getInteger('usos') || 0;
    const pidOpt = i.options.getString('produto');
    if (!codigo || !pct) return i.reply({ content: '<:wrong:1564732293812330678> Código ou desconto inválido.', flags: EPH });
    const targets = pidOpt
      ? (g.produtos[pidOpt] ? [pidOpt] : [])
      : Object.keys(g.produtos);
    if (!targets.length) return i.reply({ content: '<:wrong:1564732293812330678> Nenhum produto encontrado.', flags: EPH });
    for (const pid of targets) {
      g.cupons[`${pid}:${codigo}`] = { codigo, pct, max, usados: 0, produto: pid };
    }
    db.save();
    return i.reply({ content: `<:checkverde:1564732303345852426> Cupom **${codigo}** (${pct}%) criado para ${targets.length} produto(s).`, flags: EPH });
  }

  if (name === 'ranking') {
    const clientes = Object.entries(g.rankClientes || {}).sort((a, b) => b[1].total - a[1].total).slice(0, 10);
    const prods = Object.entries(g.rankProdutos || {}).sort((a, b) => b[1].total - a[1].total).slice(0, 10);
    const listaC = clientes.length ? clientes.map(([id, x], n) => `**${n + 1}.** <@${id}> — ${x.qtd} compra(s) · ${money(x.total)}`).join('\n') : 'Nenhuma compra entregue ainda.';
    const listaP = prods.length ? prods.map(([id, x], n) => {
      const p = g.produtos[id];
      return `**${n + 1}.** ${p?.titulo || id} — ${x.qtd} · ${money(x.total)}`;
    }).join('\n') : 'Nenhuma venda registrada ainda.';
    return i.reply({
      components: [
        box(g.cor, `### <a:trofeu:1444477454839189664> Ranking — ${i.guild.name}`, 'Ordenado por faturamento', `**Clientes**\n${listaC}`, `**Produtos**\n${listaP}`, footer()),
        row(btn('xtra:rank_send', 'Enviar no canal', P, '<:pasta:1563968810288029807>'), btn('xtra:rank_rc', 'Resetar clientes', NO, '<:lixeiraxmark:1545530370001469560>'), btn('xtra:rank_rp', 'Resetar produtos', NO, '<:lixeiraxmark:1545530370001469560>')),
      ],
      flags: EPH | V2,
    });
  }

  if (name === 'delivery') {
    const user = i.options.getUser('usuario');
    const prod = i.options.getString('produto');
    const conteudo = i.options.getString('conteudo');
    const valor = i.options.getNumber('valor') || 0;
    const pedido = { id: uid(), user: user.id, produto: prod, conteudo, valor, ts: Date.now(), por: i.user.id };
    g.pedidos.push(pedido);
    // ranking
    const rc = (g.rankClientes[user.id] ||= { qtd: 0, total: 0 });
    rc.qtd++; rc.total += valor;
    g.vendas.qtd++; g.vendas.total += valor;
    db.save();
    const corpo = `<:checkverde:1564732303345852426> **Entrega manual**\n**Produto:** ${prod}\n\`\`\`\n${conteudo}\n\`\`\``;
    await user.send(`<:caixa:1548357890233081937> Entrega de **${i.guild.name}**\n${corpo}`).catch(() => null);
    await i.reply({
      components: [box(g.cor, '### <:caixa:1548357890233081937> Produto entregue', `**Destinatário:** <@${user.id}>\n**Produto:** ${prod}\n**Valor:** ${money(valor)}`, `\`\`\`\n${conteudo}\n\`\`\``, footer())],
      flags: EPH | V2,
    });
    logTo(i.guild, 'entregas', [box(g.cor, '### <:caixa:1548357890233081937> Entrega manual', `**Cliente:** <@${user.id}>\n**Produto:** ${prod}\n**Valor:** ${money(valor)}\n**Por:** <@${i.user.id}>`)]);
    return;
  }

  if (name === 'gerarpix') {
    const nome = i.options.getString('nome');
    const chave = i.options.getString('pix');
    const valor = i.options.getNumber('valor');
    const cidade = i.options.getString('cidade') || 'SAO PAULO';
    const copia = montarPix({ nome, chave, valor, cidade });
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=10&data=${encodeURIComponent(copia)}`;
    await i.reply({
      content: `**Pix — ${money(valor)}**\n**Chave:** \`${chave}\`\n**Recebedor:** ${nome}\n\n\`\`\`\n${copia}\n\`\`\``,
      files: [{ attachment: qrUrl, name: 'pix.png' }],
    });
    return;
  }

  if (name === 'limpardm') {
    const user = i.options.getUser('usuario');
    // Discord não permite apagar DM do usuário pelo bot de forma confiável; só avisamos
    return i.reply({ content: `<:alert:1475507830932115486> <@${user.id}> — o Discord não permite ao bot apagar o histórico completo de DM do usuário. Peça para o cliente limpar a conversa, ou use entregas futuras com aviso de exclusão.`, flags: EPH });
  }

  if (name === 'lockdown') {
    const canal = i.options.getChannel('canal') || i.channel;
    if (!canal?.isTextBased?.() && canal?.type !== 0) {
      // ChannelType.GuildText = 0
    }
    const st = g.lockdown[canal.id] || { clearOnClose: false };
    const everyone = i.guild.roles.everyone.id;
    const perms = canal.permissionOverwrites?.cache?.get(everyone);
    const fechado = perms?.deny?.has?.(PermissionFlagsBits.SendMessages) || false;
    return i.reply({
      components: [
        box(g.cor, '### <:lock:1563238033418096802> Painel de Lockdown',
          `**Canal:** <#${canal.id}>\n**Status atual:** ${fechado ? '<:lock:1563238033418096802> Fechado' : '<:unlock:1564719149844926505> Aberto'}\n**Limpar ao fechar:** ${st.clearOnClose ? 'Ativado' : 'Desativado'}`,
          'Use os botões abaixo para fechar ou abrir o canal.'),
        row(
          btn(`xtra:ld_close:${canal.id}`, 'Fechar Canal', NO, '<:lock:1563238033418096802>'),
          btn(`xtra:ld_open:${canal.id}`, 'Abrir Canal', OK, '<:unlock:1564719149844926505>'),
          btn(`xtra:ld_clear:${canal.id}`, `Limpar ao fechar: ${st.clearOnClose ? 'ON' : 'OFF'}`, S, '<:vassoura:1545664452588998736>'),
        ),
      ],
      flags: EPH | V2,
    });
  }

  if (name === 'say') {
    const msg = i.options.getString('mensagem').replaceAll('\\n', '\n');
    const canal = i.options.getChannel('canal') || i.channel;
    await canal.send({ content: msg.slice(0, 2000) });
    return i.reply({ content: `<:checkverde:1564732303345852426> Mensagem enviada em <#${canal.id}>.`, flags: EPH });
  }

  if (name === 'saldo') {
    const top = Object.entries(g.saldo.users || {}).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([id, v], n) => `**${n + 1}.** <@${id}> — ${money(v)}`).join('\n') || 'Nenhum saldo registrado.';
    return i.reply({
      components: [
        box(g.cor, '### <:saco:1416639744191762535> Saldo dos membros',
          `**Depósito:** ${money(g.saldo.min)} a ${money(g.saldo.max)}\n**Método:** ${g.saldo.metodo}\n**Cooldown:** ${g.saldo.cooldown}s`,
          `**Top saldos**\n${top}`, footer()),
        row(btn('xtra:saldo_add', 'Adicionar saldo', OK, '<:MAIS:1531358597009637546>'), btn('xtra:saldo_rem', 'Remover saldo', NO, '<:menos:1548362643889463427>')),
        row(btn('xtra:saldo_cfg', 'Configurações', S, '<:configbot:1540717796332273736>'), btn('xtra:saldo_panel', 'Enviar painel no canal', P, '<:mail2:1563253223190438000>')),
      ],
      flags: EPH | V2,
    });
  }

  if (name === 'site') {
    return i.reply({
      components: [box(g.cor, '### <:globo:1548357830984208404> Site das lojas',
        'Este clone não sincroniza com o site da plataforma original.',
        '**O que você pode fazer**\n• Use os anúncios e a loja dentro do Discord\n• Defina `SITE_URL` no `.env` se quiser um link no painel',
        CFG.site ? `**Link configurado:** ${CFG.site}` : '*Nenhum SITE_URL definido.*', footer())],
      flags: EPH | V2,
    });
  }

  if (name === 'resgatar') {
    return i.reply({ content: '<:wrong:1564732293812330678> Key inválida ou não encontrada.\n*Este clone não usa o sistema de licenças da plataforma original.*', flags: EPH });
  }

  if (name === 'call') {
    const acao = i.options.getString('acao');
    const member = i.member;
    const ch = member?.voice?.channel;
    if (acao === 'entrar') {
      if (!ch) return i.reply({ content: '<:wrong:1564732293812330678> Você precisa estar em uma call de voz.', flags: EPH });
      return i.reply({ content: `<:info:1155327251810881577> Call do bot: neste clone a entrada em voz precisa do pacote \`@discordjs/voice\` + encryption. Canal detectado: **${ch.name}**.\nInstale suporte de voz na hospedagem se quiser áudio real.`, flags: EPH });
    }
    return i.reply({ content: '<:checkverde:1564732303345852426> Comando de sair da call registrado (sem sessão de voz ativa neste clone).', flags: EPH });
  }

  if (name === 'condecoracoes') {
    g.condecoracoes ||= [];
    const lista = g.condecoracoes.length
      ? g.condecoracoes.map((c, n) => `**${n + 1}.** <@&${c.cargo}> — a partir de ${money(c.min)}`).join('\n')
      : 'Nenhuma condecoração configurada.';
    return i.reply({
      components: [
        box(g.cor, '### <a:trofeu_topdesigner:1459742619293843710> Condecorações', 'Cargos automáticos por total gasto na loja.', lista, footer()),
        row(btn('xtra:cond_add', 'Adicionar', OK, '<:MAIS:1531358597009637546>'), btn('xtra:cond_clear', 'Limpar todas', NO, '<:lixeiraxmark:1545530370001469560>')),
      ],
      flags: EPH | V2,
    });
  }

  return i.reply({ content: '<:wrong:1564732293812330678> Comando não implementado.', flags: EPH });
}


const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildWebhooks,
  ],
  partials: [Partials.Message, Partials.Channel],
});

let _ready = false;
async function onReady() {
  if (_ready) return;
  _ready = true;
  console.log(`Online como ${client.user.tag}`);
  console.log(`CLIENT_ID=${process.env.CLIENT_ID || '(vazio)'} | GUILD_ID=${process.env.GUILD_ID || '(vazio → comando global)'}`);

  if (!process.env.TOKEN) console.error('<:wrong:1564732293812330678> TOKEN não definido no .env');
  if (!process.env.CLIENT_ID) console.error('<:wrong:1564732293812330678> CLIENT_ID não definido no .env (obrigatório para registrar /painel)');

  try {
    const adm = PermissionFlagsBits.Administrator;
    const cmds = [
      new SlashCommandBuilder().setName('painel').setDescription('Painel de gerenciamento da loja').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('atendimento').setDescription('Abrir ou fechar atendimento / painel de tickets').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('dashboard').setDescription('Resumo das vendas da loja').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('deletartickets').setDescription('Fecha TODOS os tickets abertos do servidor').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('repostar').setDescription('Reposta os anúncios dos produtos').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('clear_all').setDescription('Limpa todas as mensagens do canal atual').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('cargoall').setDescription('Adiciona um cargo para todos os membros')
        .addRoleOption(o => o.setName('cargo').setDescription('Cargo que será adicionado').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('avisocliente').setDescription('Envia um aviso por DM para um cliente')
        .addUserOption(o => o.setName('usuario').setDescription('Cliente que receberá o aviso').setRequired(true))
        .addStringOption(o => o.setName('mensagem').setDescription('Texto do aviso').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('compras').setDescription('Ver histórico de compras de um cliente')
        .addUserOption(o => o.setName('usuario').setDescription('Cliente').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('anunciar').setDescription('Postar anúncio de um produto em um canal')
        .addStringOption(o => o.setName('produto').setDescription('ID ou título do produto').setRequired(true))
        .addChannelOption(o => o.setName('canal').setDescription('Canal do anúncio').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('criarcupom').setDescription('Cria um cupom para um produto (ou todos)')
        .addStringOption(o => o.setName('codigo').setDescription('Código do cupom').setRequired(true))
        .addIntegerOption(o => o.setName('desconto').setDescription('Desconto em % (1-100)').setRequired(true))
        .addStringOption(o => o.setName('produto').setDescription('ID do produto (vazio = todos)').setRequired(false))
        .addIntegerOption(o => o.setName('usos').setDescription('Limite de usos (0 = ilimitado)').setRequired(false))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('ranking').setDescription('Ranking de clientes e produtos').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('delivery').setDescription('Entregar produto manualmente a um cliente')
        .addUserOption(o => o.setName('usuario').setDescription('Quem vai receber').setRequired(true))
        .addStringOption(o => o.setName('produto').setDescription('Título ou ID do produto (ou texto avulso)').setRequired(true))
        .addStringOption(o => o.setName('conteudo').setDescription('Conteúdo entregue (login, key, link...)').setRequired(true))
        .addNumberOption(o => o.setName('valor').setDescription('Valor da entrega (opcional)').setRequired(false))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('gerarpix').setDescription('Gera um pagamento Pix (QR + copia e cola)')
        .addStringOption(o => o.setName('nome').setDescription('Nome do recebedor').setRequired(true))
        .addStringOption(o => o.setName('pix').setDescription('Chave Pix').setRequired(true))
        .addNumberOption(o => o.setName('valor').setDescription('Valor do pagamento').setRequired(true))
        .addStringOption(o => o.setName('cidade').setDescription('Cidade (opcional)').setRequired(false))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('limpardm').setDescription('Tenta limpar DMs de entrega rastreadas de um usuário')
        .addUserOption(o => o.setName('usuario').setDescription('Usuário').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('lockdown').setDescription('Fechar/abrir canal e agendar')
        .addChannelOption(o => o.setName('canal').setDescription('Canal (padrão: atual)').setRequired(false))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('say').setDescription('Envia uma mensagem pelo bot')
        .addStringOption(o => o.setName('mensagem').setDescription('Texto (use \\n para pular linha)').setRequired(true))
        .addChannelOption(o => o.setName('canal').setDescription('Canal (padrão: atual)').setRequired(false))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('saldo').setDescription('Painel de saldo dos membros').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('site').setDescription('Painel de sincronização com site').setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('resgatar').setDescription('Resgata chave de licença (plataforma)')
        .addStringOption(o => o.setName('key').setDescription('Chave de licença').setRequired(true))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('call').setDescription('Entra ou sai da call de voz em que você está')
        .addStringOption(o => o.setName('acao').setDescription('entrar ou sair').setRequired(true)
          .addChoices({ name: 'entrar', value: 'entrar' }, { name: 'sair', value: 'sair' }))
        .setDefaultMemberPermissions(adm).setDMPermission(false),
      new SlashCommandBuilder().setName('condecoracoes').setDescription('Cargos automáticos por total gasto na loja').setDefaultMemberPermissions(adm).setDMPermission(false),
    ].map(c => c.toJSON());

    const rest = new REST().setToken(process.env.TOKEN);
    if (process.env.GUILD_ID) {
      try {
        await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID), { body: cmds });
        console.log(`<:checkverde:1564732303345852426> ${cmds.length} comandos registrados no servidor ${process.env.GUILD_ID}`);
      } catch (guildError) {
        const code = guildError?.code || guildError?.rawError?.code;
        console.error('<:wrong:1564732293812330678> Falha no registro por servidor:', guildError.message, code ? `(código ${code})` : '');
        if (guildError.rawError) console.error(guildError.rawError);
        // Se o servidor não autorizar comandos de aplicativo, registre globalmente
        // para que o bot continue funcionando. A propagação global pode levar até 1 hora.
        if (String(code) === '50001' || String(guildError.message).includes('Missing Access')) {
          await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: cmds });
          console.log(`<:checkverde:1564732303345852426> ${cmds.length} comandos registrados GLOBALMENTE como fallback (pode demorar até 1h)`);
        } else {
          throw guildError;
        }
      }
    } else {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: cmds });
      console.log(`<:checkverde:1564732303345852426> ${cmds.length} comandos registrados GLOBALMENTE (pode demorar até 1h)`);
    }
  } catch (e) {
    console.error('<:wrong:1564732293812330678> Falha ao registrar comandos:', e.message);
    if (e.rawError) console.error(e.rawError);
  }

  await applyPresence(client);
  for (const m of Object.values(mods)) m.events?.(client);
}

client.once('clientReady', onReady);

client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) {
      if (!canManage(i) && i.commandName !== 'painel') {
        // painel também exige, mas mensagem específica abaixo
      }
      if (!canManage(i)) return i.reply({ content: '<:wrong:1564732293812330678> Você não tem permissão para usar este comando.', flags: EPH });
      return handleSlash(i);
    }
    if (!i.customId || !i.guild) return;
    const [m, a, ...r] = i.customId.split(':');
    const mod = mods[m];
    if (!mod) return;
    if (!mod.publico?.includes(a) && !canManage(i)) return i.reply({ content: '<:wrong:1564732293812330678> Sem permissão.', flags: EPH });
    await mod.handle(i, a, r);
  } catch (e) {
    console.error(e);
    const msg = { content: '<:wrong:1564732293812330678> Ocorreu um erro.', flags: EPH };
    if (i.isRepliable()) (i.deferred || i.replied ? i.followUp(msg) : i.reply(msg)).catch(() => {});
  }
});

client.login(process.env.TOKEN);MTU4MjEzMDI5NDY0MTc5MTA2OQ.GlUQuX.Tvj0goca4yT2OTfXoe0gRfH-xAEVWTkb7EI4c0
