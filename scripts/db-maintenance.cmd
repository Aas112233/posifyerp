@echo off
rem One line a scheduler can point at, for the nightly retention sweep.
rem
rem Why a wrapper instead of a node command in the task: this repository lives under
rem "C:\Users\mhass\Documents\my project\...", and a path with spaces inside Task Scheduler's
rem "Program/command" box is how a scheduled job silently stops running. %~dp0 is this file's
rem own directory, so the task action stays a single quoted path and the job still works if the
rem folder is moved or cloned elsewhere.
rem
rem The sweep appends its report to cache\, which is gitignored: a scheduled job that prints to
rem nowhere is a job whose failures are discovered by the disk, not by the owner.
rem
rem Arguments are passed through, so the task can add --allow-production or --dry-run.
cd /d "%~dp0.."
if not exist cache mkdir cache
node scripts\db-maintenance.mjs %* >> cache\db-maintenance.log 2>&1
exit /b %ERRORLEVEL%
