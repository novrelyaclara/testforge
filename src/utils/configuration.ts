import * as vscode from 'vscode';
import { PipelineSettings } from '../verification/pipeline';

export interface Settings extends PipelineSettings {
  pythonPath: string;
  coverageFile: string;
  coverageTimeoutMs: number;
  ollamaEndpoint: string;
  allowRemoteOllama: boolean;
  model: string;
  generationTimeoutMs: number;
  contextLength: number;
  codeLens: boolean;
}

export function readSettings(scope?: vscode.Uri): Settings {
  const config = vscode.workspace.getConfiguration('testforge', scope);
  // Defaults live in package.json, so every key is always defined.
  const get = <T>(key: string) => config.get<T>(key) as T;
  return {
    pythonPath: get<string>('pythonPath').trim(),
    coverageFile: get('coverageFile'),
    coverageTimeoutMs: get<number>('coverageTimeoutSeconds') * 1000,
    ollamaEndpoint: get('ollamaEndpoint'),
    allowRemoteOllama: get('allowRemoteOllama'),
    model: get<string>('model').trim(),
    generationTimeoutMs: get<number>('generationTimeoutSeconds') * 1000,
    contextLength: get('contextLength'),
    codeLens: get('codeLens'),
    testTimeoutMs: get<number>('testTimeoutSeconds') * 1000,
    maxMutants: get('maxMutants'),
    concurrency: get('concurrency'),
    memoryMb: get('memoryLimitMb'),
    minimumMutationScore: get('minimumMutationScore'),
    sandboxExclude: get('sandboxExclude'),
  };
}

/** The interpreter chosen in Microsoft's Python extension, when it's installed. */
export async function selectedInterpreter(folder: vscode.Uri): Promise<string | undefined> {
  const extension = vscode.extensions.getExtension('ms-python.python');
  if (!extension) return undefined;
  const api = (extension.isActive ? extension.exports : await extension.activate()) as {
    environments?: {
      getActiveEnvironmentPath(resource: vscode.Uri): { path: string };
      resolveEnvironment(environment: { path: string }): Promise<{ executable: { uri?: vscode.Uri } } | undefined>;
    };
  };
  if (!api?.environments) return undefined;
  const resolved = await api.environments.resolveEnvironment(api.environments.getActiveEnvironmentPath(folder));
  return resolved?.executable.uri?.fsPath;
}
