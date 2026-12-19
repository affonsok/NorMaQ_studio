export interface SerializedUploadFile {
  relativePath: string;
  name: string;
  contentBase64?: string;
  text?: string;
}

const TEXT_TYPES = ['text/', 'application/json', 'application/xml'];
const TEXT_EXTS = ['.txt', '.md', '.csv', '.xml', '.json', '.log'];

function isTextFile(file: File): boolean {
  if (TEXT_TYPES.some((t) => file.type.startsWith(t))) return true;
  const lower = file.name.toLowerCase();
  return TEXT_EXTS.some((ext) => lower.endsWith(ext));
}

export function serializeBrowserFile(
  file: File,
  customRelativePath?: string
): Promise<SerializedUploadFile> {
  return new Promise((resolve, reject) => {
    const rawPath = customRelativePath || file.webkitRelativePath || file.name;
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Falha ao ler o arquivo ${file.name}.`));

    if (isTextFile(file)) {
      reader.onload = () => {
        resolve({
          relativePath: rawPath,
          name: file.name,
          text: typeof reader.result === 'string' ? reader.result : '',
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.includes(',') ? result.split(',')[1] : '';
        resolve({
          relativePath: rawPath,
          name: file.name,
          contentBase64: base64,
        });
      };
      reader.readAsDataURL(file);
    }
  });
}

export async function uploadProjectFolderFromInput(
  fileList: FileList,
  overrideFolderName?: string
): Promise<{ folderName: string; savedCount: number }> {
  const files = Array.from(fileList).filter((f) => !f.name.startsWith('.'));
  if (files.length === 0) {
    throw new Error('Nenhum arquivo encontrado na pasta selecionada.');
  }

  const firstRel = files[0].webkitRelativePath || '';
  const detectedRoot = firstRel.includes('/') ? firstRel.split('/')[0] : '';
  const folderName = (overrideFolderName || detectedRoot || `Projeto_${Date.now()}`).trim();

  const serialized = await Promise.all(
    files.map((f) => {
      const rel = f.webkitRelativePath || f.name;
      // Remove o diretório raiz enviado pelo navegador para gravar diretamente em hotfolder/projetos/<folderName>/<categoria>/<arquivo>
      const trimmedRel =
        detectedRoot && rel.startsWith(`${detectedRoot}/`)
          ? rel.slice(detectedRoot.length + 1)
          : rel;
      return serializeBrowserFile(f, trimmedRel);
    })
  );

  const response = await fetch('/api/hotfolder/upload-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderName, files: serialized }),
  });
  const payload = (await response.json()) as {
    folderName?: string;
    savedCount?: number;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error || 'Falha ao enviar pasta para a pasta quente.');
  }
  return {
    folderName: payload.folderName || folderName,
    savedCount: payload.savedCount || serialized.length,
  };
}
