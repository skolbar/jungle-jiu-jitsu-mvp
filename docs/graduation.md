# Graduação: permanência na faixa

Hoje, só as aulas determinam a elegibilidade na web e no mobile. A branca exige
40 aulas por ciclo, inclusive após o 4º grau. Os prazos são informativos.

## Fase 4: candidato local

Aplicar 006_progress.sql depois de 005 apenas em banco isolado. A tabela
private.progress_policy começa vazia: sem ativação, nenhum desconto.
Testar com dados sintéticos via node --test tests/attendance-db.mjs.

- Promoção: após o 4º grau, um ciclo completo permite a próxima faixa no
  grau zero, com ciclo zerado. Nos graus, consumir 40/65/75/85 e manter
  excedentes. Nenhuma promoção altera o total. A preta é manual.
- O PATCH compara o estado confirmado com a linha bloqueada. Clientes
  antigos usam o estado lido no início do pedido. Em conflito, recarregar
  antes de tentar de novo. Ajustar aulas não registra um treino.
- POST /api/admin/absences com {} simula. Aplicação explícita ou fechamento
  confirmado de relatório processa apenas dias encerrados e cobertos desde
  a ativação em São Paulo. Não há cron. Conferir changes, review e coveredThrough.
  Pendências de importação podem interromper a cobertura de toda a turma.
- Com primeira presença, contar da ativação, último treino ou fim do
  afastamento, o mais recente. Dia 45: retirar metade arredondada para
  cima. Dia 60: zerar. Treino no marco evita o respectivo desconto.
  Preservar créditos posteriores. Se o primeiro fechamento já cobrir 60
  dias, registrar somente o zeramento. Não contar durante afastamentos.
- GET /api/students/:id/progress: administrador ou próprio aluno. Notas e
  autor ficam restritos ao administrador. POST administrativo recebe leave
  (start/end inclusivos) ou reverse (eventId/reason). Reverter do mais
  recente para o mais antigo, devolvendo a diferença, nunca substituindo
  o saldo por uma foto antiga. Não apagar eventos. Revisar presenças tardias,
  afastamentos retroativos e movimentos conflitantes antes de qualquer correção.

## Etapa futura: bloquear apenas a mudança de faixa

- Registrar a data de entrada na faixa atual e o histórico das promoções.
  Não usar a criação da conta como início. Validar datas antigas com o professor
  e sinalizar cadastros sem data para revisão antes de ativar o bloqueio.
- Exigir o ciclo completo após o 4º grau e 18 meses de calendário na branca
  para ir à azul, ou 24 meses na azul para ir à roxa. Liberar na data exata
  no horário de São Paulo. Trocas de grau não reiniciam esse prazo.
- Validar no servidor e nas permissões de escrita do banco, inclusive para
  versões antigas do app. Separar correções administrativas de promoções.
  Mostrar a data de liberação nas duas aplicações.
- Testar véspera, dia exato, fim de mês, ano bissexto, datas ausentes e
  preservação das aulas excedentes apenas nos graus. Validar em homologação antes da ativação.
