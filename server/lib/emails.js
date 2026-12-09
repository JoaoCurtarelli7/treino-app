const escape = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

export function passwordResetEmail({ name, link, minutes }) {
  const text = [
    `Oi, ${name}.`,
    '',
    'Recebemos um pedido para trocar a senha da sua conta no Treino.',
    `Abra o link abaixo para criar uma senha nova. Ele vale por ${minutes} minutos e só funciona uma vez:`,
    '',
    link,
    '',
    'Se não foi você, ignore este e-mail. Sua senha continua a mesma.',
  ].join('\n');

  const html = `
    <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">
      <p style="margin:0 0 16px">Oi, ${escape(name)}.</p>
      <p style="margin:0 0 16px">Recebemos um pedido para trocar a senha da sua conta no Treino. O link vale por ${minutes} minutos e só funciona uma vez.</p>
      <p style="margin:0 0 24px"><a href="${escape(link)}" style="display:inline-block;background:#c6f432;color:#0e1013;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:10px">Criar senha nova</a></p>
      <p style="margin:0;color:#666;font-size:14px">Se não foi você, ignore este e-mail. Sua senha continua a mesma.</p>
    </div>`;

  return { subject: 'Trocar sua senha do Treino', text, html };
}
