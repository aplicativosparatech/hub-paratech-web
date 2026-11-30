using System;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;

namespace HubParatechDesktop;

static class Program
{
    private const string MutexNameGlobal = @"Global\HubParatechDesktop_SingleInstance_v2";
    private const string MutexNameLocal = @"HubParatechDesktop_SingleInstance_Local";
    private static Mutex? _instanceMutex = null;

    [STAThread]
    static void Main(string[] args)
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (s, e) =>
        {
            Debug.WriteLine($"[Hub Paratech Error] ThreadException: {e.Exception.Message}");
        };
        AppDomain.CurrentDomain.UnhandledException += (s, e) =>
        {
            Debug.WriteLine($"[Hub Paratech Error] UnhandledException: {e.ExceptionObject}");
        };

        ApplicationConfiguration.Initialize();

        bool forceStealth = false;
        bool isSetup = false;
        bool isInstall = false;
        bool isUninstall = false;
        bool isRestart = false;

        foreach (var arg in args)
        {
            var lower = arg.Trim().ToLowerInvariant();
            if (lower == "--stealth" || lower == "--oculto" || lower == "--silent") forceStealth = true;
            if (lower == "--setup" || lower == "--config") isSetup = true;
            if (lower == "--install") isInstall = true;
            if (lower == "--uninstall") isUninstall = true;
            if (lower == "--restart" || lower == "--relaunch" || lower == "--kill-others") isRestart = true;
        }

        // =========================================================================
        // BLINDAGEM CAMADA 1: Verificação Ativa de Processos do Sistema Operacional
        // =========================================================================
        int currentPid = Environment.ProcessId;
        string currentProcessName = Process.GetCurrentProcess().ProcessName;
        var existingProcesses = Process.GetProcessesByName(currentProcessName);

        if (existingProcesses.Length > 1)
        {
            if (isRestart)
            {
                // Se foi solicitado reinício explícito (ex: após auto-update), encerra as instâncias antigas
                foreach (var p in existingProcesses)
                {
                    if (p.Id != currentPid)
                    {
                        try
                        {
                            p.Kill();
                            p.WaitForExit(2000);
                        }
                        catch { }
                    }
                }
            }
            else if (!isUninstall && !isSetup)
            {
                // Já existe outra instância ativa do Hub Paratech rodando!
                // Encerra IMEDIATAMENTE para garantir que NUNCA existam dois processos ou dois ícones no Tray.
                Debug.WriteLine($"[Hub Paratech] Processo duplicado detectado ({existingProcesses.Length} instâncias). Encerrando PID {currentPid}.");
                return;
            }
        }

        // =========================================================================
        // BLINDAGEM CAMADA 2: Mutex de Sincronização (Global + Local com try-catch)
        // =========================================================================
        bool isNewInstance = false;
        try
        {
            _instanceMutex = new Mutex(true, MutexNameGlobal, out isNewInstance);
        }
        catch (UnauthorizedAccessException)
        {
            // Se o mutex global foi criado com privilégios diferentes (ex: SYSTEM ou Admin), tenta o local
            try
            {
                _instanceMutex = new Mutex(true, MutexNameLocal, out isNewInstance);
            }
            catch
            {
                isNewInstance = (existingProcesses.Length <= 1);
            }
        }
        catch
        {
            isNewInstance = (existingProcesses.Length <= 1);
        }

        if (!isNewInstance && !isUninstall && !isSetup && !isRestart)
        {
            Debug.WriteLine($"[Hub Paratech] Mutex ocupado. Encerramento da instância duplicada PID {currentPid}.");
            return;
        }

        if (isUninstall)
        {
            StartupManager.DisableAutoStart();
            ParatechDialog.ShowInfo("Hub Paratech foi desvinculado da inicialização do Windows.", "Hub Paratech");
            return;
        }

        if (isInstall)
        {
            if (StartupManager.InstallToSystem(out string targetExe, out string err))
            {
                ParatechDialog.ShowSuccess($"Hub Paratech instalado com sucesso em:\n{targetExe}\n\nO monitoramento foi registrado para iniciar com o Windows em modo protegido e sem duplicidade.", "Instalação Concluída");
            }
            else
            {
                ParatechDialog.ShowError($"Falha na instalação automática: {err}\nExecute como Administrador.", "Hub Paratech");
            }
            return;
        }

        if (isSetup)
        {
            Application.Run(new SetupForm());
            return;
        }

        // Se o token nunca foi configurado, abre a tela de setup primeiro para o técnico
        var config = ConfigManager.Load();
        if (string.IsNullOrWhiteSpace(config.HubToken))
        {
            var setup = new SetupForm();
            if (setup.ShowDialog() != DialogResult.OK)
            {
                // Recarrega apos fechar o setup
                config = ConfigManager.Load();
            }
        }

        // Se o token estiver configurado, garante a instalação persistente limpa no sistema
        if (!string.IsNullOrWhiteSpace(config.HubToken) && config.IniciarComWindows)
        {
            StartupManager.EnsurePersistentInstallation(forceStealth || config.ModoOculto);
        }

        // Executa o contexto da bandeja garantindo apenas 1 ícone
        try
        {
            Application.Run(new TrayContext(forceStealth));
        }
        finally
        {
            if (_instanceMutex != null)
            {
                try { _instanceMutex.ReleaseMutex(); } catch { }
                _instanceMutex.Dispose();
                _instanceMutex = null;
            }
        }
    }
}
