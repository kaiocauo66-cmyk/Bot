// CRIAR CANAL DE TICKET
client.on('interactionCreate', async interaction => {
  if (!interaction.isButton() || interaction.customId !== 'abrir_ticket') return;

  const guild = interaction.guild;
  const categoria = guild.channels.cache.get(config.ticketCategoryId);
  const staffRole = guild.roles.cache.get(config.staffRoleId);

  const channel = await guild.channels.create({
    name: `ticket-${interaction.user.username}`,
    type: 0,
    parent: categoria.id,
    permissionOverwrites: [
      { id: guild.id, deny: ['ViewChannel'] },
      { id: interaction.user.id, allow: ['ViewChannel', 'SendMessages'] },
      { id: staffRole.id, allow: ['ViewChannel', 'SendMessages', 'ManageChannels'] }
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

  await channel.send({ content: `<@${interaction.user.id}>`, embeds: [mensagemEmbed], components: [botoesTicket] });
  await interaction.reply({ content: `✅ Ticket criado: ${channel.url}`, ephemeral: true });
});
