# Guia prático de backup para pequenos escritórios

Este texto foi escrito para o projeto como exemplo de documento longo. Ele reúne recomendações comuns de cópia de segurança para escritórios com até vinte computadores, sem depender de uma equipe de TI dedicada.

## Por que o backup falha na prática

A maioria dos escritórios acredita que tem backup até o dia em que precisa dele. Os motivos de falha se repetem: a cópia é feita no mesmo disco que o original, o HD externo fica sempre conectado e é criptografado junto pelo ransomware, ninguém confere se a rotina está rodando, ou a restauração nunca foi testada e descobre-se tarde que os arquivos estão incompletos.

Outro problema frequente é confundir sincronização com backup. Serviços que sincronizam pastas entre computadores replicam também os erros: um arquivo apagado ou corrompido em uma máquina é apagado ou corrompido em todas, em poucos segundos. Backup de verdade guarda versões antigas e fica separado do uso diário.

## A regra 3-2-1

A recomendação mais conhecida é a regra 3-2-1: manter pelo menos três cópias dos dados, em dois tipos diferentes de mídia, sendo uma delas fora do escritório. Na prática, para um escritório pequeno, isso costuma significar os arquivos de trabalho no servidor ou computador principal, uma cópia diária em um disco de rede ou HD externo, e uma cópia em nuvem ou em um disco levado para outro endereço toda semana.

Uma variação mais recente acrescenta duas exigências: uma das cópias deve ser imutável ou desconectada (offline), e a restauração deve ter zero erros quando testada. É a chamada regra 3-2-1-1-0.

## O que copiar

Antes de escolher ferramenta, é preciso listar o que importa. Em geral entram: documentos e planilhas da equipe, o banco de dados do sistema de gestão, os arquivos fiscais (como XML de notas), e-mails que não ficam no servidor do provedor, e as configurações de equipamentos importantes, como o roteador e o firewall.

Programas instalados normalmente não precisam de backup, porque podem ser reinstalados. Já o banco de dados do sistema de gestão merece atenção especial: copiar os arquivos do banco com o sistema aberto pode gerar uma cópia inconsistente. O certo é usar a ferramenta de exportação do próprio sistema ou parar o serviço durante a cópia.

## Frequência e retenção

A frequência deve acompanhar quanto trabalho a empresa aceita perder. Se refazer um dia inteiro de lançamentos é inaceitável, o backup precisa ser feito várias vezes ao dia. Para a maioria dos escritórios pequenos, uma cópia diária no fim do expediente, com versões guardadas por 30 dias, e uma cópia mensal guardada por 12 meses atende bem.

Guardar versões é o que permite voltar para antes de um problema que demorou a ser notado, como uma planilha que foi sobrescrita há duas semanas ou um ataque que ficou dias silencioso antes de criptografar os arquivos.

## Teste de restauração

Um backup que nunca foi restaurado é apenas uma suposição. O teste mínimo recomendado é mensal: escolher alguns arquivos ao acaso, restaurar em uma pasta separada e abrir cada um. A cada seis meses, vale simular a perda de um computador inteiro e cronometrar quanto tempo leva para deixá-lo funcionando de novo.

Registrar a data e o resultado de cada teste em uma planilha simples ajuda a perceber falhas e serve de prova, caso um cliente ou auditor pergunte.

## Responsabilidades

Em escritórios pequenos, o backup costuma ficar "com todo mundo", o que na prática significa com ninguém. É importante nomear uma pessoa responsável por conferir os avisos da rotina e uma substituta para as férias. A conferência leva poucos minutos por semana.

## Plano de ação sugerido

1. Fazer o inventário do que precisa ser copiado até o fim do mês.
2. Configurar a cópia diária automática e a cópia semanal fora do escritório.
3. Fazer o primeiro teste de restauração assim que a rotina estiver rodando.
4. Definir a pessoa responsável e a substituta.
5. Revisar o plano a cada seis meses ou sempre que entrar um sistema novo.

Com essas medidas, um escritório pequeno passa de "achamos que temos backup" para "sabemos que conseguimos voltar a trabalhar em poucas horas", que é o que realmente importa quando algo dá errado.
