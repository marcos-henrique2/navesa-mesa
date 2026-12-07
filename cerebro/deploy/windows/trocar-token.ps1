<#
  Troca o token da assinatura do Claude (CLAUDE_CODE_OAUTH_TOKEN) e reinicia o serviço.
  Quando usar: a tela do cérebro mostra "Claude sem login" (o token dura cerca de 1 ano).
  Antes: no SEU PC, rode `claude setup-token` e copie o token. Depois, no servidor, como Administrador:
    C:\Projetos\navesa-cerebro\cerebro\deploy\windows\trocar-token.ps1
#>
. "$PSScriptRoot\comum.ps1"
Assert-Admin
if (-not (Test-Path -LiteralPath $Script:ArquivoEnv)) { throw "Nao achei $($Script:ArquivoEnv). Rode o instalar.ps1." }

$seguro = Read-Host -AsSecureString 'Cole o token novo (nao aparece na tela) e tecle Enter'
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim()
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ($token -notmatch '^sk-ant-[A-Za-z0-9_-]{20,}$') { throw 'Isso nao parece um token do `claude setup-token` (comeca com sk-ant-). Nada foi alterado.' }

Set-ValorEnv 'CLAUDE_CODE_OAUTH_TOKEN' $token
Remove-Variable token
Write-Ok 'Token gravado no cerebro.env.'

Write-Passo 'Reiniciando o servico'
Restart-Service -Name $Script:NomeServico
if (Wait-Health 60) { Write-Ok 'Cerebro no ar. Faca uma pergunta na tela para confirmar o login.' }
else { Write-Host "O cerebro nao respondeu. Veja os logs em $($Script:Dados)\logs." -ForegroundColor Red; exit 1 }
