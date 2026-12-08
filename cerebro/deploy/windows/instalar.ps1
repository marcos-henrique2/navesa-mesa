<#
  Instala o cérebro como serviço Windows (doc cerebro-servidor §1 e §8, passo 8).
  Pré-requisitos (checklist do doc, passos 1 a 7): Node 22+, git, usuário local svc-cerebro (sem
  admin), clone em C:\Projetos\navesa-cerebro, token do `claude setup-token` e a URL do banco à mão.

  Rode como Administrador:
    cd C:\Projetos\navesa-cerebro\cerebro\deploy\windows
    .\instalar.ps1                       # IP 172.16.0.92, porta 8787
    .\instalar.ps1 -NomeDns cerebro.navesa.local   # se houver nome DNS para o servidor

  Pode rodar de novo sem perder nada: pastas, cerebro.env, certificado e conversas existentes ficam.
#>
param(
  [string]$Ip = '172.16.0.92',
  [int]$Porta = 8787,
  [string]$NomeDns = ''
)
. "$PSScriptRoot\comum.ps1"
Assert-Admin

# WinSW pinado (MIT, github.com/winsw/winsw). O GitHub não publica digest para esse release:
# o SHA-256 abaixo foi calculado do arquivo baixado em 07/12/2026. Se o download não bater, o
# script PARA (arquivo trocado ou corrompido).
$WinswVersao = 'v2.12.0'
$WinswUrl    = "https://github.com/winsw/winsw/releases/download/$WinswVersao/WinSW-x64.exe"
$WinswSha256 = '05B82D46AD331CC16BDC00DE5C6332C1EF818DF8CEEFCD49C726553209B3A0DA'

# ---------------------------------------------------------------- 1. conferências
Write-Passo 'Conferindo pre-requisitos'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node nao encontrado. Instale o Node 22 LTS (para todos os usuarios) e rode de novo.' }
$versaoNode = (& $node -v).Trim()
if ([int]($versaoNode.TrimStart('v').Split('.')[0]) -lt 22) { throw "Node $versaoNode e antigo: precisa 22 ou maior." }
if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { throw 'git nao encontrado.' }
if (-not (Get-LocalUser -Name $Script:Conta -ErrorAction SilentlyContinue)) {
  throw "Usuario $($Script:Conta) nao existe. Faca o passo 3 do checklist (New-LocalUser) e rode de novo."
}
$admins = Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object { $_.Name -match "\\$([regex]::Escape($Script:Conta))$" }
if ($admins) { throw "$($Script:Conta) esta no grupo Administradores. Tire de la (o servico nao pode ser admin)." }
$sid = Get-SidConta $Script:Conta
Write-Ok "Node $versaoNode em $node; conta $($Script:Conta) ok."

# ---------------------------------------------------------------- 2. pastas e permissões
Write-Passo "Criando $($Script:Dados) com permissoes"
$adm = @("$($Script:SidSystem):(OI)(CI)F", "$($Script:SidAdmins):(OI)(CI)F")
New-Item -ItemType Directory -Force -Path $Script:Dados | Out-Null
Set-AclExata $Script:Dados $adm
$modificar = @('conversas', 'relatorios', 'uso', 'memoria', 'logs', 'claude')
foreach ($p in $modificar) {
  $c = Join-Path $Script:Dados $p
  New-Item -ItemType Directory -Force -Path $c | Out-Null
  Set-AclExata $c ($adm + "*$($sid):(OI)(CI)M")
}
foreach ($p in @('segredos', 'vazio', 'cert')) {
  $c = Join-Path $Script:Dados $p
  New-Item -ItemType Directory -Force -Path $c | Out-Null
  Set-AclExata $c ($adm + "*$($sid):(OI)(CI)RX")
}
# svc-cerebro só ATRAVESSA a raiz (lista nada além das subpastas que tem permissão).
Invoke-Externo 'icacls.exe' @($Script:Dados, '/grant', "*$($sid):(RX)", '/Q') 'Permissao da raiz'

New-Item -ItemType Directory -Force -Path $Script:App, $Script:Releases, $Script:PastaServico | Out-Null
Set-AclExata $Script:App ($adm + "*$($sid):(OI)(CI)RX")
# Só leitura: o WinSW grava os logs (inclusive o do wrapper) em <logpath> = ProgramData\...\logs.
Set-AclExata $Script:PastaServico ($adm + "*$($sid):(OI)(CI)RX")
Write-Ok 'Pastas prontas.'

# ---------------------------------------------------------------- 3. cerebro.env
Write-Passo 'Configuracao (cerebro.env)'
if (-not (Test-Path -LiteralPath $Script:ArquivoEnv)) {
  $modelo = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'cerebro.env.exemplo') -Raw -Encoding UTF8
  $modelo = $modelo.Replace('__APP__', $Script:App).Replace('__DADOS__', $Script:Dados).Replace('__IP__', $Ip).Replace('__PORTA__', [string]$Porta)
  [IO.File]::WriteAllText($Script:ArquivoEnv, $modelo, (New-Object Text.UTF8Encoding($false)))
  Write-Ok "Criado $($Script:ArquivoEnv)"
} else {
  Write-Ok 'cerebro.env ja existe: mantido.'
}
Set-AclExata $Script:ArquivoEnv @("$($Script:SidSystem):F", "$($Script:SidAdmins):F", "*$($sid):R")

if (-not (Get-ValorEnv 'CEREBRO_SESSAO_SEGREDO')) {
  Set-ValorEnv 'CEREBRO_SESSAO_SEGREDO' (New-SegredoAleatorio 32)
  Write-Ok 'Segredo da sessao gerado.'
}
# O servidor confere o cabecalho Host (DNS rebinding): com nome DNS, ele tambem precisa valer.
if ($NomeDns -and -not (Get-ValorEnv 'CEREBRO_HOSTS_PERMITIDOS')) {
  Set-ValorEnv 'CEREBRO_HOSTS_PERMITIDOS' "${Ip}:${Porta},${NomeDns}:${Porta}"
  Write-Ok "Enderecos aceitos: ${Ip}:${Porta} e ${NomeDns}:${Porta}."
}
if (-not (Get-ValorEnv 'CEREBRO_SENHA_HASH')) {
  Write-Host '    Escolha a senha da tela de login do cerebro (minimo 10 caracteres).'
  $hash = (& $node (Join-Path $PSScriptRoot 'gerar-senha.mjs'))
  if ($LASTEXITCODE -ne 0 -or -not $hash) { throw 'Nao foi possivel gerar o hash da senha.' }
  Set-ValorEnv 'CEREBRO_SENHA_HASH' ([string]$hash).Trim()
  Remove-Variable hash
  Write-Ok 'Hash da senha gravado (a senha em si nao fica em lugar nenhum).'
}

# ---------------------------------------------------------------- 4. certificado
if (-not (Test-Path -LiteralPath (Join-Path $Script:Dados 'cert\cerebro.pfx')) -or -not (Get-ValorEnv 'CEREBRO_TLS_PFX_SENHA')) {
  & (Join-Path $PSScriptRoot 'gerar-certificado.ps1') -Ip $Ip -NomeDns $NomeDns
} else {
  Write-Ok 'Certificado HTTPS ja existe: mantido.'
}

# ---------------------------------------------------------------- 5. token e banco
if (-not (Get-ValorEnv 'CLAUDE_CODE_OAUTH_TOKEN') -or -not (Get-ValorEnv 'SUPABASE_DB_URL')) {
  Write-Passo 'Cole o token e a URL do banco'
  Write-Host '    O Bloco de Notas vai abrir o cerebro.env. Preencha:'
  Write-Host '      CLAUDE_CODE_OAUTH_TOKEN=  (o token do `claude setup-token` do seu PC)'
  Write-Host '      SUPABASE_DB_URL=          (postgresql://cerebro_leitor.<ref>:<senha>@...pooler.supabase.com:5432/postgres)'
  Write-Host '    Salve (Ctrl+S) e feche o Bloco de Notas para continuar.'
  Start-Process notepad.exe -ArgumentList "`"$($Script:ArquivoEnv)`"" -Wait
  # O Bloco de Notas pode salvar com BOM: regrava sem BOM.
  $texto = [IO.File]::ReadAllText($Script:ArquivoEnv)
  [IO.File]::WriteAllText($Script:ArquivoEnv, $texto.TrimStart([char]0xFEFF), (New-Object Text.UTF8Encoding($false)))
}
foreach ($k in @('CLAUDE_CODE_OAUTH_TOKEN', 'SUPABASE_DB_URL', 'CEREBRO_SENHA_HASH', 'CEREBRO_SESSAO_SEGREDO', 'CEREBRO_TLS_PFX_SENHA')) {
  if (-not (Get-ValorEnv $k)) { throw "$k esta vazio no cerebro.env. Preencha e rode o instalar.ps1 de novo." }
}
if ((Get-ValorEnv 'SUPABASE_DB_URL') -match 'service_role') { throw 'SUPABASE_DB_URL parece usar a service_role. Use a role cerebro_leitor.' }
Write-Ok 'cerebro.env completo.'

# ---------------------------------------------------------------- 6. build e versão
Write-Passo 'Compilando e preparando a versao (pode levar alguns minutos)'
& (Join-Path $PSScriptRoot 'atualizar.ps1') -SemPull -SemReiniciar
if ($LASTEXITCODE -ne 0) { throw 'Build/testes falharam. Corrija e rode o instalar.ps1 de novo.' }

# ---------------------------------------------------------------- 7. WinSW
Write-Passo "Instalando o servico $($Script:NomeServico)"
$exe = Join-Path $Script:PastaServico "$($Script:NomeServico).exe"
$xml = Join-Path $Script:PastaServico "$($Script:NomeServico).xml"
if (-not (Test-Path -LiteralPath $exe) -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -ne $WinswSha256) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $tmp = "$exe.download"
  Invoke-WebRequest -Uri $WinswUrl -OutFile $tmp -UseBasicParsing
  $h = (Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash
  if ($h -ne $WinswSha256) {
    Remove-Item -LiteralPath $tmp -Force
    throw "SHA-256 do WinSW nao confere (esperado $WinswSha256, veio $h). Instalacao interrompida."
  }
  Move-Item -LiteralPath $tmp -Destination $exe -Force
}
Write-Ok "WinSW $WinswVersao conferido (SHA-256)."

$modeloXml = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'NavesaCerebro.xml') -Raw -Encoding UTF8
$modeloXml = $modeloXml.Replace('__NODE__', $node).Replace('__ENV__', $Script:ArquivoEnv).Replace('__APP__', $Script:App).Replace('__DADOS__', $Script:Dados)
[IO.File]::WriteAllText($xml, $modeloXml, (New-Object Text.UTF8Encoding($false)))

$existente = Get-Service -Name $Script:NomeServico -ErrorAction SilentlyContinue
if ($existente) {
  if ($existente.Status -ne 'Stopped') { Stop-Service -Name $Script:NomeServico -Force }
  Invoke-Externo $exe @('uninstall') 'Remover servico antigo'
  Start-Sleep -Seconds 2
}
Invoke-Externo $exe @('install') 'Instalar servico'

# "Fazer logon como serviço" para svc-cerebro (secedit; sem isso o serviço não inicia com a conta).
$tmpDir = Join-Path $env:TEMP "cerebro-secedit-$PID"
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
try {
  Invoke-Externo 'secedit.exe' @('/export', '/cfg', "$tmpDir\atual.inf", '/areas', 'USER_RIGHTS', '/quiet') 'Ler direitos de usuario'
  $linha = Get-Content "$tmpDir\atual.inf" -Encoding Unicode | Where-Object { $_ -match '^SeServiceLogonRight\s*=' } | Select-Object -First 1
  if (-not $linha -or $linha -notmatch [regex]::Escape("*$sid")) {
    $nova = if ($linha) { "$linha,*$sid" } else { "SeServiceLogonRight = *$sid" }
    $inf = "[Unicode]`r`nUnicode=yes`r`n[Version]`r`nsignature=`"`$CHICAGO`$`"`r`nRevision=1`r`n[Privilege Rights]`r`n$nova`r`n"
    [IO.File]::WriteAllText("$tmpDir\novo.inf", $inf, [Text.Encoding]::Unicode)
    Invoke-Externo 'secedit.exe' @('/configure', '/db', "$tmpDir\novo.sdb", '/cfg', "$tmpDir\novo.inf", '/areas', 'USER_RIGHTS', '/quiet') 'Conceder logon como servico'
  }
} finally {
  Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Ok "$($Script:Conta) pode fazer logon como servico."

$senhaConta = Read-Host -AsSecureString "Senha do usuario $($Script:Conta) (a do passo 3 do checklist)"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($senhaConta)
try {
  # PowerShell 5.1: Invoke-CimMethod não tem -Filter; pega a instância antes e passa pelo pipeline.
  $svcCim = Get-CimInstance -ClassName Win32_Service -Filter "Name='$($Script:NomeServico)'"
  if (-not $svcCim) { throw "Servico $($Script:NomeServico) nao encontrado depois do install." }
  $r = $svcCim | Invoke-CimMethod -MethodName Change -Arguments @{
    StartName = ".\$($Script:Conta)"; StartPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ($r.ReturnValue -ne 0) { throw "Nao consegui definir a conta do servico (Win32_Service.Change = $($r.ReturnValue))." }
Invoke-Externo 'sc.exe' @('config', $Script:NomeServico, 'start=', 'delayed-auto') 'Inicio atrasado'
Write-Ok "Servico configurado para rodar como $($Script:Conta), inicio automatico atrasado."

# ---------------------------------------------------------------- 8. subir e conferir
Write-Passo 'Iniciando'
Start-Service -Name $Script:NomeServico
if (-not (Wait-Health 90)) {
  throw "O cerebro nao respondeu em 90 s. Veja $($Script:Dados)\logs\NavesaCerebro.err.log e mande para o Dex."
}
$conta = (Get-CimInstance Win32_Service -Filter "Name='$($Script:NomeServico)'").StartName
Write-Ok "Servico no ar como $conta."

Write-Host ''
Write-Host 'PRONTO. Proximos passos:' -ForegroundColor Green
Write-Host "  1. Copie $($Script:Dados)\cert\cerebro.cer para o seu PC, clique duas vezes > Instalar certificado >"
Write-Host '     Usuario atual > Autoridades de Certificacao Raiz Confiaveis.'
Write-Host "  2. No seu PC, abra https://$($Ip):$Porta e entre com a senha que voce escolheu."
Write-Host '  3. Firewall: so a regra do passo 7 do checklist (porta 8787 para a LAN).'
