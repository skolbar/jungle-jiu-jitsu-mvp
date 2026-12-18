# Presenças | Candidato da fase 9 (não ativado)

A mudança de banco está em supabase/sql/005_attendance_integrity.sql. Não aplicar em produção nesta fase. O script operacional de abril não foi substituído. Nunca usar os dois importadores em paralelo.

## Contrato

- record_training: presença manual; decide_check_ins: decisão de um ou mais IDs revisados, pela hora de criação do check-in. Rejeição não credita. Falha de uma operação cancela o lote inteiro. Campo ignored inclui IDs já decididos ou ausentes; credited conta somente novas presenças. Cliente sem IDs recebe 409 no lote e pode validar individualmente. A API valida o administrador antes de usar o cliente de servidor. Não distribuir a chave de serviço no app.
- import_training: o mesmo cálculo por aluno e dia local. A função privada bloqueia a linha do aluno antes de consultar o intervalo do dia e atualizar os dois contadores. A garantia vale para esses três escritores no isolamento padrão READ COMMITTED; escritas externas e o script antigo não seguem esse protocolo. Histórico antigo não é alterado. Adicionar aulas manualmente continua sendo ajuste separado.
- private.training_imports: hash do arquivo, intervalo declarado, créditos acumulados, pendências e confirmação. A simulação não grava. Relatório confirmado idêntico não é reaplicado. Um arquivo pendente pode ser reapresentado após resolver os e-mails, creditando só o que faltar. Mesmo arquivo com período diferente é rejeitado. Pendências não devem ser interpretadas como ausência.
- training_summary: última presença por aluno antes da paginação, dia civil de São Paulo; histórico nulo não é automaticamente ausência. Resumo operacional não executa penalidades.
- A primeira cobertura precisa de verificação humana do intervalo inicial. Os intervalos confirmados seguintes precisam tocar ou sobrepor o período já confirmado. Não confirmar lacunas, dias abertos, relatórios incompletos ou períodos com pendências. Não inferir cobertura apenas pela primeira e última linha. Não usar o dia anterior à ativação para penalidades. Em fase 4, conciliar retornos fora de ordem antes de descontar.

## Importador candidato

Executar a partir da pasta Update_supabase, onde já existe a biblioteca xlsx. Usar exclusivamente relatórios confiáveis da academia. A primeira aba deve ter cabeçalhos Tipo, E-mail, Data e opcionalmente Hora. Horários são locais; na falta de hora, assume meio-dia. Nunca colocar chaves em argumentos ou no Git.

- Simulação offline: node "<pasta do projeto web>/scripts/importar-presencas.mjs" relatorio.xlsx
- A simulação informa SHA-256, linhas inválidas e chaves e-mail/dia, não o saldo real. Para testar contra uma instância Supabase local isolada, configurar SUPABASE_URL (HTTP localhost ou 127.0.0.1) e SUPABASE_SERVICE_ROLE_KEY locais no processo. Não lê o .env operacional. Não enviar planilha real ao ambiente de testes.
- Em dados fictícios: acrescentar --inicio AAAA-MM-DD --fim AAAA-MM-DD --consultar para simular no banco. credited nesse modo é uma previsão. Conferir unresolvedLines. Usar --aplicar SHA256 no lugar de --consultar somente para gravar no ambiente local. Acrescentar --confirmar-cobertura apenas após validar o período fechado e a abrangência do relatório. Verificar confirmed no resultado.
## Operação remota futura, somente após autorização e implantação de 005/006

O candidato não foi instalado na rotina semanal. Não usar os dois scripts no mesmo período. Antes da transição, pausar a rotina antiga e conciliar o último lote e as datas com o responsável. Não ativar a política de faltas junto com essa transição sem revisão separada.

1. Na pasta Update_supabase, usar Node com as dependências instaladas e executar a simulação offline acima. Validar período completo do relatório original, linhas, repetidas e hash. Nunca inferir datas de cobertura pela primeira e última presença.
2. Em um processo privado, configurar SUPABASE_URL exatamente como https://gwagbwoljsugyqhzwxig.supabase.co e SUPABASE_SERVICE_ROLE_KEY pelo mecanismo de segredos do operador. Não colocar chaves na linha de comando, na planilha ou em variáveis públicas. Não usar chaves reais em testes.
3. Para consultar, juntar ao comando offline: --projeto gwagbwoljsugyqhzwxig --inicio AAAA-MM-DD --fim AAAA-MM-DD --consultar. Isso transmite as linhas à RPC do projeto indicado, sem gravar. Conferir credited, existing, repeated, unresolvedLines e replay. A consulta não valida sozinha a continuidade da cobertura.
4. Somente após revisão, substituir --consultar por --aplicar seguido do SHA-256 exibido na leitura offline. O candidato repete a prévia antes de gravar e bloqueia o lote remoto inteiro se houver pendências nessa prévia. Resolver e consultar novamente. Se a planilha mudar, refazer a leitura. O banco é a autoridade final: verificar também pendências na resposta da gravação.
5. Acrescentar --confirmar-cobertura apenas para intervalo encerrado, completo, contínuo e aprovado. Uma vez ativada a política, essa opção pode processar descontos de toda a turma. Sem ela, creditar não fecha a cobertura. Conferir confirmed e registrar período, hash e contagens sem dados pessoais. Um replay já confirmado não grava novamente.
6. Em timeout ou resultado inesperado, parar, consultar o mesmo arquivo e conferir o histórico do lote antes de qualquer nova tentativa. Nunca usar o script antigo para recuperar resposta perdida. Encerrar a sessão com credenciais ao terminar.

## Testes e implantação futura

No projeto web: npm test, npm run typecheck, npm run build. Para PostgreSQL local: node --test tests/attendance-db.mjs (imagem local public.ecr.aws/supabase/postgres:17.6.1.159, sem rede, sem montagem de arquivos, dados sintéticos, descarte automático). No mobile: npm test, npm run typecheck, npm run lint.

Antes de publicar, testar também com PostgREST e Auth locais e contas fictícias (aluno/admin), cliente Android anterior e novo, períodos atrasados e restauração. Exigir aprovação, backup atualizado, suspensão coordenada de gravações e revisão de escritores externos. Publicar estrutura aditiva, API e clientes compatíveis antes de religar importações. Se houver conflito, suspender gravações, preservar eventos e reconciliar os IDs afetados; não subtrair créditos em massa nem restaurar toda a produção automaticamente.
