# Magazine Studio

Editor local para transformar PDFs em revistas digitais interativas, com visual editorial e experiência realista de folhear páginas.

## Desenvolvimento

```bash
npm install
npm run dev
```

Abra `http://127.0.0.1:5173`.

## Recursos

- Importação e conversão de PDFs no dispositivo.
- Experiência de leitura baseada no [Leafthrough](https://github.com/dmtrbrl/leafthrough).
- Páginas com dobra, sombras, arraste, inércia e frente e verso.
- Menu de seções e painel de apresentação da edição.
- Lupa de leitura, tela cheia e navegação por teclado.
- Modo de leitura acessível com extração híbrida local, revisão de blocos, fonte ajustável e alto contraste.
- Exportação em ZIP para hospedagem estática. Descompacte e publique o conteúdo da pasta, mantendo o index.html e a pasta paginas no mesmo nível.

## Acessibilidade e exportação

O editor combina a camada de texto do PDF com OCR em português executado em um worker local. Use **Revisar acessibilidade** para organizar os blocos, corrigir o texto ou reprocessar uma dupla.

**Baixar pacote web** permite hospedar a edição com imagens separadas. **Baixar HTML offline** gera um arquivo independente com as imagens e o leitor incorporados.

## Build

```bash
npm run build
```

O resultado é gerado em `dist`.
