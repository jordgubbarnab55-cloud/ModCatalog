@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set "REPO=jordgubbarnab55-cloud/ModCatalog"

echo ============================================================
echo  ModCatalog - deploy everything that is committed on main
echo  1. checks  2. rebase  3. tests  4. D1 migrations
echo  5. Worker  6. push  7. #mods message  8. wait for Pages
echo ============================================================

rem The GitHub token for git and gh (never printed).
if not exist secrets\github_tokenclassic.txt (
    echo secrets\github_tokenclassic.txt is missing.
    goto :fail
)
set /p GH_TOKEN=<secrets\github_tokenclassic.txt
set "GIT_TERMINAL_PROMPT=0"
set "REMOTE=https://x-access-token:!GH_TOKEN!@github.com/%REPO%.git"

echo.
echo [1/8] Working tree
for /f %%b in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%b"
if not "!BRANCH!"=="main" (
    echo You are on "!BRANCH!", not main.
    goto :fail
)
set "DIRTY="
for /f "delims=" %%l in ('git status --porcelain') do set "DIRTY=1"
if defined DIRTY (
    echo Uncommitted changes. Commit them with a message describing the
    echo change, then run this again:
    git status --short
    goto :fail
)
echo Clean.

echo.
echo [2/8] Rebase onto the latest main
git fetch -q "!REMOTE!" main
if errorlevel 1 goto :fail
git rebase -q FETCH_HEAD
if errorlevel 1 (
    echo Rebase failed; resolve it, or run "git rebase --abort".
    goto :fail
)
rem What this deploy pushes (empty when main is already up to date).
set "SITE_CHANGED="
set "BOTTEXT_CHANGED="
for /f "delims=" %%f in ('git diff --name-only FETCH_HEAD HEAD') do (
    set "F=%%f"
    if "!F:~0,5!"=="site/" set "SITE_CHANGED=1"
    if "!F!"=="mod-contract/tags.json" set "SITE_CHANGED=1"
    if "!F!"=="bot-text.json" set "BOTTEXT_CHANGED=1"
)

echo.
echo [3/8] Tests
pushd worker
call node --test
if errorlevel 1 (
    popd
    goto :fail
)
popd
python -m unittest discover -s tests
if errorlevel 1 goto :fail
echo Tests passed.

rem The Worker goes live before the push: the pushed site and workflows
rem may call Worker routes or tables this deploy adds.
echo.
echo [4/8] D1 migrations (asks before applying new ones)
pushd worker
call npx wrangler d1 migrations apply modcatalog-forum --remote
if errorlevel 1 (
    popd
    goto :fail
)

echo.
echo [5/8] Deploy the Cloudflare Worker
call npx wrangler deploy
if errorlevel 1 (
    popd
    goto :fail
)
popd

echo.
echo [6/8] Push
git push -q "!REMOTE!" HEAD:main
if errorlevel 1 goto :fail
for /f %%s in ('git rev-parse HEAD') do set "SHA=%%s"
git fetch -q "!REMOTE!" main
echo Pushed !SHA!.

echo.
echo [7/8] #mods message
if defined BOTTEXT_CHANGED (
    gh workflow run mods-message.yml -R %REPO% -f mode=edit
    if errorlevel 1 goto :fail
    echo Started "Post #mods message" in edit mode.
) else (
    echo bot-text.json unchanged; skipped.
)

echo.
echo [8/8] GitHub Pages
if not defined SITE_CHANGED (
    echo No site changes pushed; skipped.
    goto :done
)
set "RUNID="
for /l %%i in (1,1,12) do (
    if not defined RUNID (
        for /f "delims=" %%r in ('gh run list -R %REPO% --workflow deploy-site.yml --commit !SHA! --limit 1 --json databaseId --jq ".[0].databaseId"') do set "RUNID=%%r"
        if not defined RUNID timeout /t 5 /nobreak >nul
    )
)
if not defined RUNID (
    echo No Deploy site run found for !SHA!; check
    echo   https://github.com/%REPO%/actions
    goto :done
)
echo Deploy site run !RUNID!:
gh run watch !RUNID! -R %REPO% --exit-status >nul
if errorlevel 1 (
    echo The Pages deploy failed. If its log says "No artifacts named
    echo github-pages", re-run it: gh run rerun !RUNID! -R %REPO%
    goto :fail
)
echo Pages deployed.

:done
echo.
echo Done.
echo   Site:   https://jordgubbarnab55-cloud.github.io/ModCatalog/
echo   Worker: https://modcatalog.modcatalog-worker.workers.dev
pause
exit /b 0

:fail
echo.
echo *** FAILED - see the error above ***
pause
exit /b 1
