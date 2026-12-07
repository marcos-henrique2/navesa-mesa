<#
  Gera o certificado HTTPS autoassinado do cérebro (doc cerebro-servidor §1.7) e grava:
    C:\ProgramData\NavesaCerebro\cert\cerebro.pfx  (chave privada; senha aleatória no cerebro.env)
    C:\ProgramData\NavesaCerebro\cert\cerebro.cer  (público: instale no PC do Marcos como raiz confiável)
  Rode como Administrador. Depois de gerar de novo: Restart-Service NavesaCerebro e reinstale o .cer nos PCs.
#>
param(
  [string]$Ip = '172.16.0.92',
  [string]$NomeDns = '',
  [int]$Anos = 3
)
. "$PSScriptRoot\comum.ps1"
Assert-Admin

$pasta = Join-Path $Script:Dados 'cert'
New-Item -ItemType Directory -Force -Path $pasta | Out-Null
if (-not (Test-Path -LiteralPath $Script:ArquivoEnv)) { throw "Nao achei $($Script:ArquivoEnv). Rode o instalar.ps1." }

Write-Passo "Gerando certificado para $Ip $NomeDns"
$san = "IPAddress=$Ip"
if ($NomeDns) { $san = "DNS=$NomeDns&$san" }
$cert = New-SelfSignedCertificate `
  -Subject 'CN=Cerebro Navesa' `
  -FriendlyName 'Cerebro Navesa (HTTPS LAN)' `
  -TextExtension @("2.5.29.17={text}$san", '2.5.29.37={text}1.3.6.1.5.5.7.3.1', '2.5.29.19={critical}{text}ca=0') `
  -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
  -KeyExportPolicy Exportable `
  -NotAfter (Get-Date).AddYears($Anos) `
  -CertStoreLocation 'Cert:\LocalMachine\My'

try {
  $senhaTexto = New-SegredoAleatorio 24
  $senha = ConvertTo-SecureString -String $senhaTexto -AsPlainText -Force
  Export-PfxCertificate -Cert $cert -FilePath (Join-Path $pasta 'cerebro.pfx') -Password $senha -Force | Out-Null
  Export-Certificate -Cert $cert -FilePath (Join-Path $pasta 'cerebro.cer') -Force | Out-Null
} finally {
  # O Node lê o PFX do disco; não precisa ficar no repositório de certificados do Windows.
  Remove-Item -LiteralPath "Cert:\LocalMachine\My\$($cert.Thumbprint)" -Force
}
Set-ValorEnv 'CEREBRO_TLS_PFX' (Join-Path $pasta 'cerebro.pfx')
Set-ValorEnv 'CEREBRO_TLS_PFX_SENHA' $senhaTexto
Remove-Variable senhaTexto, senha

$sid = Get-SidConta $Script:Conta
Set-AclExata $pasta @("$($Script:SidSystem):(OI)(CI)F", "$($Script:SidAdmins):(OI)(CI)F", "*$($sid):(OI)(CI)R")
Write-Ok "Certificado valido ate $($cert.NotAfter.ToString('dd/MM/yyyy')). Impressao digital: $($cert.Thumbprint)"
Write-Host "    Copie $(Join-Path $pasta 'cerebro.cer') para o seu PC e instale em 'Autoridades de Certificacao Raiz Confiaveis'."
