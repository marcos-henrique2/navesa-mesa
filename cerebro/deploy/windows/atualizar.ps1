<#
  Atualiza o cérebro no servidor (doc cerebro-servidor §1.8). Rode como Administrador:
    C:\Projetos\navesa-cerebro\cerebro\deploy\windows\atualizar.ps1

  1. git pull --ff-only no clone
  2. npm ci, npm test, npm run typecheck, npm run build (no clone). Falhou → PARA aqui; o serviço
     continua na versão anterior, sem reiniciar.
  3. Copia dist + node_modules + certs para releases\AAAAMMDD-HHMMSS (pasta nova; a versão em uso
     não é tocada: no Windows o npm ci não consegue trocar o claude.exe de uma pergunta em andamento,
     e o rollback precisa do node_modules antigo inteiro).
  4. Aponta a junction "atual" para a versão nova, reinicia o serviço e espera o /health.
     Sem /health em 60 s → volta a junction para a versão anterior e reinicia de novo.
  5. Guarda as 3 versões mais recentes.

  -SemPull: não roda git pull (usado pelo instalar.ps1 logo depois do clone).
  -SemReiniciar: só prepara a versão e aponta "atual" (instalação, antes de o serviço existir).
#>
param([switch]$SemPull, [switch]$SemReiniciar)
. "$PSScriptRoot\comum.ps1"
Assert-Admin

Push-Location $Script:Cerebro
try {
  if (-not $SemPull) {
    Write-Passo 'Baixando a versao nova (git pull)'
    Invoke-Externo 'git' @('-C', $Script:Clone, 'pull', '--ff-only') 'git pull'
  }
  $commit = (& git -C $Script:Clone rev-parse --short HEAD).Trim()

  Write-Passo 'Instalando dependencias (npm ci)'
  Invoke-Externo 'npm.cmd' @('ci', '--no-audit', '--no-fund') 'npm ci'
  Write-Passo 'Rodando os testes'
  Invoke-Externo 'npm.cmd' @('test') 'npm test'
  Invoke-Externo 'npm.cmd' @('run', 'typecheck') 'typecheck'
  Write-Passo 'Compilando'
  Invoke-Externo 'npm.cmd' @('run', 'build') 'build'
} catch {
  Write-Host "`nFALHOU: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Nada foi trocado: o servico continua na versao anterior. Mande o print para o Dex.' -ForegroundColor Red
  exit 1
} finally {
  Pop-Location
}

Write-Passo 'Preparando a pasta da versao'
New-Item -ItemType Directory -Force -Path $Script:Releases | Out-Null
$nome = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$commit"
$destino = Join-Path $Script:Releases $nome
New-Item -ItemType Directory -Path $destino | Out-Null
foreach ($sub in @('dist', 'node_modules', 'certs')) {
  & robocopy.exe (Join-Path $Script:Cerebro $sub) (Join-Path $destino $sub) /E /NFL /NDL /NJH /NJS /NP /R:2 /W:2 | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copia de $sub falhou (robocopy $LASTEXITCODE)." }
}
Copy-Item -LiteralPath (Join-Path $Script:Cerebro 'package.json') -Destination $destino
Write-Ok $destino

$anterior = Get-AlvoAtual
Set-AlvoAtual $destino

if ($SemReiniciar) {
  Write-Ok "Versao $nome pronta (servico nao reiniciado)."
  exit 0
}

Write-Passo 'Reiniciando o servico'
Restart-Service -Name $Script:NomeServico
if (Wait-Health 60) {
  Write-Ok "Cerebro no ar na versao $nome."
} else {
  Write-Aviso 'O cerebro nao respondeu em 60 s. Voltando para a versao anterior.'
  if ($anterior) {
    Set-AlvoAtual $anterior
    Restart-Service -Name $Script:NomeServico
    if (Wait-Health 60) { Write-Aviso "Voltou para $anterior. Veja os logs em $($Script:Dados)\logs e mande para o Dex." }
    else { Write-Host "Nem a versao anterior respondeu. Veja os logs em $($Script:Dados)\logs." -ForegroundColor Red }
  }
  exit 1
}

# Guarda as 3 mais recentes (nunca apaga a atual nem a anterior).
$manter = @($destino, $anterior) | Where-Object { $_ }
Get-ChildItem -LiteralPath $Script:Releases -Directory | Sort-Object Name -Descending | Select-Object -Skip 3 |
  Where-Object { $manter -notcontains $_.FullName } |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
