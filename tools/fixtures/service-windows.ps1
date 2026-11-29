param([ValidateSet("prepare","claim","duplicate","refuse","remove")][string]$Action,[string]$Root,[string]$Name)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $Name -notmatch '^kraka[0-9a-f]{12}$') { throw 'Disposable Windows runner required' }
$credential = Join-Path $Root 'credential.xml'
if ($Action -eq 'prepare') {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $password = ConvertTo-SecureString ('K!9a'+[Convert]::ToBase64String($bytes)) -AsPlainText -Force
  $user = New-LocalUser $Name -Password $password -Description ('Kraka disposable '+$Name)
  [PSCredential]::new(($env:COMPUTERNAME+'\'+$Name), $password) | Export-Clixml -LiteralPath $credential
  $cfg = Join-Path $Root 'rights.inf'
  secedit /export /cfg $cfg /areas USER_RIGHTS /quiet
  if ($LASTEXITCODE) {throw 'Cannot read logon rights'}
  $lines = @(Get-Content $cfg)
  $right = @($lines | Where-Object {$_ -match '^SeServiceLogonRight\s*='}) | Select-Object -First 1
  if ($right) { $lines = $lines.Replace($right, ($right.TrimEnd()+',*'+$user.SID.Value)) }
  else { $lines = $lines -replace '^\[Privilege Rights\]$', ("[Privilege Rights]`r`nSeServiceLogonRight = *"+$user.SID.Value) }
  $lines | Set-Content $cfg -Encoding Unicode
  secedit /configure /db (Join-Path $Root 'rights.sdb') /cfg $cfg /areas USER_RIGHTS /quiet
  if ($LASTEXITCODE) {throw 'Cannot grant service logon'}
  icacls $Root /grant ("${Name}:(RX)") | Out-Null
  if ($LASTEXITCODE) {throw 'Cannot traverse test directory'}
} elseif ($Action -eq 'claim') {
  $caseNumber = Get-Content -Raw (Join-Path $Root 'case')
  if ($caseNumber -notmatch '^[1-4]$') { throw 'Invalid service case' }
  $state = Join-Path $Root ("service-"+$caseNumber+"/state")
  # The service account publishes a downloaded release and replaces the active pointer during an upgrade.
  icacls (Join-Path $Root 'prefix') /grant ("${Name}:(OI)(CI)M") /T | Out-Null
  if ($LASTEXITCODE) {throw 'Cannot grant launch access'}
  icacls (Split-Path $state) /grant ("${Name}:(RX)") | Out-Null
  icacls $state /grant:r ("${Name}:(OI)(CI)F") '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' /T | Out-Null
  if ($LASTEXITCODE) {throw 'Cannot grant directory access'}
  $old = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  icacls $state /remove:g ("*"+$old) /T | Out-Null
  icacls $state /setowner $Name /T | Out-Null
  if ($LASTEXITCODE) {throw 'Cannot assign owner'}
} elseif ($Action -eq 'duplicate') {
  $cred = Import-Clixml -LiteralPath $credential
  $caseNumber = Get-Content -Raw (Join-Path $Root 'case')
  if ($caseNumber -notmatch '^[1-4]$') { throw 'Invalid service case' }
  $state = Join-Path $Root ("service-"+$caseNumber+"/state")
  $p = Start-Process -FilePath $env:KRAKA_CASE_EXE -ArgumentList ('start --state-dir "'+$state+'"') -Credential $cred -WorkingDirectory $state -Wait -PassThru -RedirectStandardOutput (Join-Path $Root 'duplicate.json')
  if ($p.ExitCode) {throw 'Duplicate launch failed'}
  Get-Content (Join-Path $Root 'duplicate.json') -Raw
} elseif ($Action -eq 'refuse') {
  # Runs a release against the claimed state directory as its owner and reports how it ended.
  $cred = Import-Clixml -LiteralPath $credential
  $caseNumber = Get-Content -Raw (Join-Path $Root 'case')
  if ($caseNumber -notmatch '^[1-4]$') { throw 'Invalid service case' }
  $state = Join-Path $Root ("service-"+$caseNumber+"/state")
  $out = Join-Path $Root 'refuse.out'
  $err = Join-Path $Root 'refuse.err'
  $p = Start-Process -FilePath $env:KRAKA_CASE_EXE -ArgumentList ('start --state-dir "'+$state+'"') -Credential $cred -WorkingDirectory $state -Wait -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  # Get-Content returns a decorated string that ConvertTo-Json writes as an object.
  @{ code = $p.ExitCode; stderr = [IO.File]::ReadAllText($err) } | ConvertTo-Json -Compress
} else {
  $user = Get-LocalUser -Name $Name -ErrorAction SilentlyContinue
  if ($user) {
    if ($user.Description -ne ('Kraka disposable '+$Name)) {throw 'Foreign OS account'}
    Remove-LocalUser -SID $user.SID
  }
}
