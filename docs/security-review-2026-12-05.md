# Revisao de acesso e seguranca - 2026-12-05

## Escopo e preservacao de dados

Revisao de codigo web, dependencias e leitura dos avisos/politicas Supabase.
Nenhum INSERT, UPDATE, DELETE, migracao, mudanca de senha ou alteracao de configuracao
foi executado no banco. Testes de escrita usam clientes simulados, sem conexao remota.
O arquivo local preexistente app.json nao faz parte desta alteracao.

## Correcoes no codigo

| Prioridade | Risco | Tratamento |
| --- | --- | --- |
| Alta | Dependencias com avisos de seguranca, incluindo Next.js | Atualizacao de dependencias e nova auditoria antes da entrega. Nem todo advisory se aplica a hospedagem Vercel. |
| Alta | Proxy apenas verificava existencia do cookie; renovacoes em Server Components nao persistiam | Validacao no Auth e propagacao do cookie renovado para request e response antes da renderizacao. Layouts/API continuam validando papel. |
| Alta | Endpoints legados criavam perfil sem Auth ou mudavam email apenas no perfil | POST/PUT antigos de /api/students retornam 410 depois de autenticar admin. Web e mobile atuais usam create-user e PATCH por ID. |
| Alta | Somar aulas/graduar lia e sobrescrevia valores sem verificar concorrencia | Comparacao atomica dos valores lidos no filtro UPDATE; conflito retorna 409, sem repetir automaticamente a escrita. |
| Media | Falhas temporarias de Auth/banco confundidas com logout | 503 para indisponibilidade; erro recuperavel na interface; carregamento de perfil limitado a 15s. |
| Media | Guardas cliente podiam usar estado de carregamento da rota publica | Estado de carregamento associado a rota privada atual. |
| Media | URLs aceitavam protocolos executaveis e credenciais embutidas | URLs novas de conteudo, avatar e parceiro restritas a HTTP(S). Dados existentes nao foram modificados. |
| Media | JSON de tamanho ilimitado | Limite de 64 KiB durante leitura do corpo, antes da validacao, inclusive sem Content-Length. |
| Media | Configuracao inicial poderia ser habilitada acidentalmente em producao | Endpoints de setup so podem ser habilitados em NODE_ENV=development. |
| Media | Cliente privilegiado sem marcador de servidor | Adicionado server-only para impedir importacao por componentes cliente. |
| Media | Requisicoes de escrita com origem externa | Origem divergente rejeitada antes de autenticar; app nativo sem Origin continua suportado. |
| Media | Detalhes de banco em erros publicos | Respostas genericas em rotas de alunos, conteudos, parceiros, comunicados e presencas; codigo de erro registrado no servidor. |
| Baixa | CSP permitia unsafe-eval em producao | Mantido apenas em desenvolvimento. unsafe-inline permanece por compatibilidade com Next.js. |

## Pendencias que NAO estao corrigidas apenas pelo codigo

1. **Alta: leitura publica de contents.** A politica `Everyone can view contents`
   tem USING true para public. Links podem ser lidos diretamente pela Data API,
   contornando o bloqueio visual por faixa. Exige politica RLS por faixa/grau e
   ajuste de como listar metadados de aulas bloqueadas. Nao basta filtrar a API web:
   ha leituras diretas do cliente Supabase. Nao foi alterada nesta rodada.
2. **Alta: criacao direta de check_ins.** A politica `Students can create check-ins`
   verifica somente student_id=auth.uid(), nao status/validated_by/validated_at.
   A API usa pending, mas a regra do banco precisa impor o mesmo para chamadas diretas.
   Nao foi alterada nesta rodada.
3. **Alta: atomicidade de presencas/check-ins.** POST /api/attendances e aprovacao
   individual/em lote executam multiplas escritas separadas. Falha parcial pode
   deixar presenca, status e contadores divergentes; repeticao pode duplicar aulas.
   Solucao completa exige RPC transacional com controle de permissao e idempotencia.
   A protecao de concorrencia adicionada em add-classes/graduacao NAO resolve esses fluxos.
4. **Media: senhas vazadas.** Advisor Supabase informa protecao desativada.
   Habilitacao depende de configuracao Auth e avaliacao das senhas padrao existentes.
   Nenhuma senha foi modificada.
5. **Media: observabilidade.** Vercel atual retinha apenas uma hora de runtime logs.
   Uma falha da noite anterior nao pode ser descartada por ausencia de logs atuais.
   Recomenda-se monitoramento externo e retencao apropriada, sem contratar servico agora.
6. **Media: erros residuais.** Fluxos de criacao de usuario/troca de senha e falha
   parcial em check-ins ainda tem mensagens especificas do provedor. Revisar junto
   com a transacao de check-in e controles de autenticacao.
7. **Media: autenticacao.** Ainda dependemos dos limites de Auth do provedor. Avaliar
   limitacao distribuida por origem/usuario e MFA para administradores, sem bloqueios
   locais em memoria que falham em ambientes serverless.

## Validacao e publicacao

Executar `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` e
`npm audit --omit=dev`. Testes cobrem renovacao de cookies, cookie forjado,
indisponibilidade, papeis administrativos, origem externa, URLs, limite de corpo,
endpoints antigos e conflitos de contadores. Nao substituem teste completo de
sessao expirada no navegador nem homologacao administrativa.

Estas alteracoes sao locais ate que um deploy validado seja publicado.
Nao foi gerado AAB nem modificada a aplicacao mobile.

### Resultado desta rodada

- 14 testes automatizados aprovados, com Auth e banco simulados.
- `npm run typecheck`: aprovado.
- `npm run build`: aprovado com Next.js 16.5.0, incluindo geracao de paginas.
- ESLint: zero erros depois do ajuste do carregador de testes; 77 avisos
  de tipagem, hooks, imagens e variaveis ainda existentes. Nao foram suprimidos.
- `npm audit --omit=dev`: zero vulnerabilidades conhecidas apos atualizacao.
- Login local abriu no navegador sem erros de console; imagem conferida.
- Ambiente local sem credenciais Supabase: login real e painel administrativo
  da NOVA versao ainda precisam de homologacao antes de publicar.
- Nao houve commit, push ou deploy em producao nesta rodada.
