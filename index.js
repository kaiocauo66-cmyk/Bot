const { Client, GatewayIntentBits, Collection, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField, EmbedBuilder } = require('discord.js');
const config = require('./config.json');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

client.on('ready', () => {
  console.log(`✅ Logado como ${client.user.tag}!`);
  client.user.setActivity('Sistema de Tickets', { type: 'WATCHING' });
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isButton()) return;

  const { customId, user, channel, guild } = interaction;
  const staffRole = guild.roles.cache.get(config.staffRoleId);

  // FINALIZAR TICKET
  if (customId === 'finalizar_ticket') {
    await interaction.reply({ content: '✅ Ticket finalizado! O canal será fechado em 3 segundos...', ephemeral: false });
    setTimeout(() => channel.delete(), 3000);
    return;
  }

  // ASSUMIR TICKET
  if (customId === 'assumir_ticket') {
    await channel.send(`📢 <@${user.id}> assumiu este ticket!`);
    await interaction.reply({ content: '✅ Você assumiu este ticket!', ephemeral: true });
    return;
  }

  // PAINEL STAFF
  if (customId === 'painel_staff') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return interaction.reply({ content: '❌ Você não tem permissão!', ephemeral: true });
    }
    const embed = new EmbedBuilder()
      .setColor('#2f3136')
      .setTitle('🛡️ Painel de Controle — Staff')
      .setDescription('Comandos disponíveis:\n\n`/fechar` — Fechar ticket\n`/arquivar` — Arquivar conversa\n`/renomear` — Mudar nome do canal')
      .setTimestamp();
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  // SAIR TICKET
  if (customId === 'sair_ticket') {
    await interaction.reply({ content: '👋 Você saiu deste ticket. Permissão removida!', ephemeral: true });
    await channel.permissionOverwrites.edit(user.id, { ViewChannel: false });
    return;
  }
});

// COMANDO PARA ABRIR PAINEL DE TICKETS
client.on('messageCreate', async message => {
  if (message.content === '!painel-tickets') {
    if (!message.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;

    const embed = new EmbedBuilder()
      .setColor('#2f3136')
      .setTitle('📋 Atendimento')
      .setDescription('Clique abaixo para abrir um ticket de suporte!');

    const botoes = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('abrir_ticket')
        .setLabel('Abrir Ticket')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🎫')
    );

    await message.channel.send({ embeds: [embed], components: [botoes] });
  }

  // CRIAR TICKET
  if (message.interaction?.customId === 'abrir_ticket' || message.content === 'CRIAR_TICKET') return;
});

// CRIAR CANAL DE TICKET
client.on('interactionCreate', async interaction => {
  if (!interaction.isButton() || interaction.customId !== 'abrir_ticket') return;

  const guild = interaction.guild;
  const categoria = guild.channels.cache.get(config.ticketCategoryId);
  const staffRole = guild.roles.cache.get(config.staffRoleId);

  const canal = await guild.channels.create({
    name: `ticket-${interaction.user.username}`,
    type: 0,
    parent: categoria.id,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
      { id: staffRole.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels] }
    ]
  });

  const mensagemEmbed = new EmbedBuilder()
    .setColor('#2f3136')
    .setDescription('Pedimos que aguarde. Nossa equipe de **SUPORTE/AUXILIAR** realizará seu atendimento o mais rápido possível.\n\nAgradecemos pela compreensão!');

  const botoesTicket = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('finalizar_ticket').setLabel('Finalizar Ticket').setStyle(ButtonStyle.Success).setEmoji('✅'),
    new ButtonBuilder().setCustomId('assumir_ticket').setLabel('Assumir Ticket').setStyle(ButtonStyle.Secondary).setEmoji('🛠️'),
    new ButtonBuilder().setCustomId('painel_staff').setLabel('Painel Staff').setStyle(ButtonStyle.Secondary).setEmoji('🛡️'),
    new ButtonBuilder().setCustomId('sair_ticket').setLabel('Sair Ticket').setStyle(ButtonStyle.Danger).setEmoji('❌')
  );

  await canal.send({ content: `<@${interaction.user.id}>`, embeds: [mensagemEmbed], components: [botoesTicket] });
  await interaction.reply({ content: `✅ Ticket criado: ${canal.url}`, ephemeral: true });
});

client.login(config.token);MTU4MjEzMDI5NDY0MTc5MTA2OQ.GxPlf1.7vDHYyZIW4TRRfqgOWS5z1IOEiHRvITLf88cWM
