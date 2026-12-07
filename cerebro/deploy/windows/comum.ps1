# Funções e caminhos compartilhados pelos scripts do cérebro (dot-source: . "$PSScriptRoot\comum.ps1").
# Nada aqui imprime segredo.

$ErrorActionPreference = 'Stop'

$Script:NomeServico = 'NavesaCerebro'
$Script:Conta       = 'svc-cerebro'
$Script:Clone       = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path   # C:\Projetos\navesa-cerebro
$Script:Cerebro     = Join-Path $Script:Clone 'cerebro'
$Script:App         = 'C:\Projetos\navesa-cerebro-app'                            # releases + junction + serviço
$Script:Releases    = Join-Path $Script:App 'releases'
$Script:Atual       = Join-Path $Script:App 'atual'
$Script:PastaServico = Join-Path $Script:App 'servico'
$Script:Dados       = 'C:\ProgramData\NavesaCerebro'
$Script:ArquivoEnv  = Join-Path $Script:Dados 'segredos\cerebro.env'
$Script:UrlHealth   = 'http://127.0.0.1:8788/health'

# SIDs fixos (não dependem do idioma do Windows): SYSTEM e Administradores.
$Script:SidSystem = '*S-1-5-18'
$Script:SidAdmins = '*S-1-5-32-544'

function Assert-Admin {
  $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Abra o PowerShell como Administrador e rode de novo.'
  }
}

function Write-Passo([string]$texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Write-Ok([string]$texto)    { Write-Host "    OK: $texto" -ForegroundColor Green }
function Write-Aviso([string]$texto) { Write-Host "    ATENCAO: $texto" -ForegroundColor Yellow }

# Roda um executável e falha se o código de saída não for 0.
function Invoke-Externo([string]$exe, [string[]]$argumentos, [string]$descricao) {
  & $exe @argumentos
  if ($LASTEXITCODE -ne 0) { throw "$descricao falhou (codigo $LASTEXITCODE)." }
}

# ACL explícita: remove herança e dá exatamente as permissões pedidas (formato icacls: '*SID:(OI)(CI)F').
function Set-AclExata([string]$caminho, [string[]]$concessoes) {
  $parametros = @($caminho, '/inheritance:r')
  foreach ($c in $concessoes) { $parametros += @('/grant:r', $c) }
  Invoke-Externo 'icacls.exe' ($parametros + @('/Q')) "Permissao em $caminho"
}

function Get-SidConta([string]$conta) {
  (New-Object Security.Principal.NTAccount($conta)).Translate([Security.Principal.SecurityIdentifier]).Value
}

# Lê/grava CHAVE=valor no cerebro.env sem mexer nas outras linhas (preserva a ACL do arquivo).
function Get-ValorEnv([string]$chave) {
  $linha = Get-Content -LiteralPath $Script:ArquivoEnv -Encoding UTF8 | Where-Object { $_ -match "^\s*$([regex]::Escape($chave))=" } | Select-Object -First 1
  if (-not $linha) { return '' }
  return ($linha -replace "^\s*$([regex]::Escape($chave))=", '').Trim().Trim('"')
}

function Set-ValorEnv([string]$chave, [string]$valor) {
  $linhas = @(Get-Content -LiteralPath $Script:ArquivoEnv -Encoding UTF8)
  $achou = $false
  $novas = foreach ($l in $linhas) {
    if ($l -match "^\s*#?\s*$([regex]::Escape($chave))=") {
      if (-not $achou) { $achou = $true; "$chave=$valor" }
    } else { $l }
  }
  if (-not $achou) { $novas = @($novas) + "$chave=$valor" }
  # UTF-8 sem BOM (o --env-file do Node leria o BOM como parte da primeira chave).
  [IO.File]::WriteAllLines($Script:ArquivoEnv, [string[]]$novas, (New-Object Text.UTF8Encoding($false)))
}

function New-SegredoAleatorio([int]$bytes = 32) {
  $b = New-Object byte[] $bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return ([Convert]::ToBase64String($b)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

# Espera o /health local responder { ok: true }.
function Wait-Health([int]$segundos = 60) {
  $limite = (Get-Date).AddSeconds($segundos)
  while ((Get-Date) -lt $limite) {
    try {
      $r = Invoke-RestMethod -Uri $Script:UrlHealth -TimeoutSec 3 -UseBasicParsing
      if ($r.ok -eq $true) { return $true }
    } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Get-AlvoAtual {
  if (-not (Test-Path -LiteralPath $Script:Atual)) { return $null }
  $item = Get-Item -LiteralPath $Script:Atual -Force
  if ($item.LinkType -ne 'Junction') { throw "$($Script:Atual) existe mas nao e uma junction." }
  return [string]($item.Target | Select-Object -First 1)
}

# Aponta a junction "atual" para outra versão (o processo que já roda não é afetado).
function Set-AlvoAtual([string]$alvo) {
  if (Test-Path -LiteralPath $Script:Atual) {
    # Remove só a junction, nunca o conteúdo do alvo.
    [IO.Directory]::Delete($Script:Atual, $false)
  }
  New-Item -ItemType Junction -Path $Script:Atual -Target $alvo | Out-Null
}
