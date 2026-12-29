# Painel privado do CRM na Cloudflare

O Worker `crm-seller-web` atende em `crm.filipenos.com`. O painel consulta os
pedidos e relatórios e permite cadastrar matérias-primas, compras, receitas e
variações em **Composição**. O custo dos kits e os simuladores usam as mesmas
regras do aplicativo. A sincronização da Shopee e as migrações continuam no
Electron.

## Acesso e conexão

Mantenha o domínio e a API inteiros protegidos pela aplicação do Cloudflare
Access. A política deve permitir os dois usuários autorizados. O Worker valida
a assinatura do token, o emissor e a audiência antes de servir o painel ou
acessar o Turso. Domínios alternativos de preview e `workers.dev` ficam
desabilitados.

Configure estes segredos no Worker, no painel **Workers & Pages → Settings →
Variables and Secrets**:

| Segredo | Valor |
|---|---|
| `CF_ACCESS_TEAM_DOMAIN` | URL HTTPS da equipe do Zero Trust no domínio `cloudflareaccess.com`. |
| `CF_ACCESS_AUD` | Identificador de audiência da aplicação Access do CRM. |
| `TURSO_DATABASE_URL` | URL do mesmo banco Turso do desktop. |
| `TURSO_AUTH_TOKEN` | Token de leitura desse banco. |
| `TURSO_WRITE_AUTH_TOKEN` | Token com escrita nesse banco, usado só para operações de composição. |

O arquivo de configuração do projeto é público. Cadastre os valores como
segredos do Worker. Em desenvolvimento, use um banco de teste e um arquivo
`.dev.vars` ignorado pelo Git.

## Publicar

Com acesso à conta Cloudflare, autentique o Wrangler usando `npx wrangler
login`. Outra opção é definir o identificador da conta e o token de deploy em
`.env.cloudflare`, a partir do arquivo de exemplo.

```sh
npm run build:web
npm run deploy:web
# Com credenciais da Cloudflare num arquivo local
node --env-file=.env.cloudflare --run deploy:web
```

O deploy confere os nomes dos segredos antes de publicar e usa os valores já
cadastrados no Worker.
