// Textos institucionales de PULSE.

export const AVISO_PRIVACIDAD_URL = "/aviso-de-privacidad";

// Versión vigente del aviso de privacidad. Al cambiarla, a los colaboradores se les pedirá
// aceptar de nuevo al entrar. Debe coincidir con AVISO_VERSION en server/rpc.mjs.
export const AVISO_VERSION = "2026-12-16";
export const AVISO_VERSION_LABEL = "16 de diciembre de 2026";

// PDF del aviso integral (ya cargado en S3). Si el nombre del objeto cambia, actualízalo aquí.
export const AVISO_PDF_URL =
  "https://pulse-wellpeak-recursos.s3.amazonaws.com/descargas/Aviso_de_privacidad_WellPeak_161226.pdf";

// Texto corto que acompaña la casilla de aceptación al crear una cuenta en PULSE.
export const AVISO_PULSE_CORTO =
  "Despacho de Asesoría Empresarial, S.A. de C.V. (WellPeak), con domicilio en Av. Revolución 1267, piso 19 A, " +
  "Los Alpes, Álvaro Obregón, C.P. 01010, Ciudad de México, usará tus datos de registro, respuestas y avance para " +
  "administrar tu cuenta, preparar tu programa y elaborar informes de grupo. No pedimos datos sensibles. Tu empresa " +
  "nunca recibe respuestas individuales. Para limitar el uso de tus datos escribe a contacto@wellpeak.com.mx. " +
  "Consulta el aviso integral en wellpeak.com.mx/aviso-de-privacidad.html.";

// Aviso de privacidad integral (cubre el sitio y la app). Fuente: aviso aprobado del 16 de diciembre de 2026.
export type BloqueAviso = string | { lista: string[] };
export interface SeccionAviso { titulo?: string; bloques: BloqueAviso[]; }

export const AVISO_PRIVACIDAD_INTRO =
  "Este aviso aplica al sitio wellpeak.com.mx, a la aplicación PULSE y a los demás servicios de WellPeak.";

export const AVISO_PRIVACIDAD: SeccionAviso[] = [
  { titulo: "1. Responsable de tus datos", bloques: [
    "Despacho de Asesoría Empresarial, S.A. de C.V. (en adelante, «WellPeak»), con domicilio en Avenida Revolución 1267, " +
    "piso 19 A, colonia Los Alpes, alcaldía Álvaro Obregón, C.P. 01010, Ciudad de México, es responsable del tratamiento de " +
    "tus datos personales. WellPeak y PULSE son servicios que presta esta empresa.",
    "Contacto para temas de privacidad: contacto@wellpeak.com.mx.",
  ] },
  { titulo: "2. Datos personales que tratamos", bloques: [
    "En el sitio y por nuestros canales de contacto: nombre, empresa, cargo, número aproximado de colaboradores de la empresa, " +
    "correo electrónico, teléfono o WhatsApp, servicios y temas de interés, y lo que decidas escribirnos en un mensaje.",
    "En PULSE: nombre, apellidos, correo electrónico, contraseña de acceso, empresa y área a la que perteneces, tus respuestas " +
    "a los diagnósticos, cuestionarios y preguntas abiertas, los resultados de tus evaluaciones y tu avance en los programas y eventos.",
    "Datos sensibles: no te pedimos datos personales sensibles, como los relativos a tu salud, creencias religiosas, opiniones " +
    "políticas o preferencia sexual. Te pedimos no incluirlos en mensajes ni en preguntas abiertas. Si algún servicio llegara a " +
    "necesitarlos, te lo informaremos antes y solicitaremos tu consentimiento expreso y por escrito.",
  ] },
  { titulo: "3. Para qué usamos tus datos", bloques: [
    "Finalidades necesarias para darte el servicio:",
    { lista: [
      "Atender tu solicitud, comunicarnos contigo, agendar reuniones y enviarte la propuesta o el material que pediste.",
      "Crear y administrar tu cuenta de PULSE y darte soporte.",
      "Aplicar los diagnósticos, mostrarte tus resultados y preparar tu programa de desarrollo.",
      "Registrar tu avance y elaborar informes de grupo para la empresa que contrató el servicio, en los términos de la sección 4.",
      "Cumplir las obligaciones legales que nos correspondan.",
    ] },
    "Finalidades adicionales, que requieren tu consentimiento:",
    { lista: ["Enviarte información sobre programas, eventos, promociones y novedades de WellPeak."] },
    "Si no quieres que usemos tus datos para esta finalidad adicional, escríbenos en cualquier momento a contacto@wellpeak.com.mx " +
    "con el asunto «No deseo recibir información». Tu negativa no afecta los servicios que solicites o ya recibes.",
  ] },
  { titulo: "4. Confidencialidad de tus respuestas en PULSE", bloques: [
    "Tus respuestas y resultados individuales son confidenciales. No los entregamos a tu empresa ni a tus jefes, y no señalamos a " +
    "ninguna persona, salvo que tú lo autorices de forma expresa o que una autoridad competente lo requiera conforme a la ley.",
    "Tu empresa solo recibe resultados agrupados de áreas con 5 o más participantes. Los comentarios de preguntas abiertas pueden " +
    "incluirse en esos informes sin tu nombre; por eso te sugerimos no escribir en ellos datos que te identifiquen.",
    "Dentro de WellPeak, solo el personal autorizado consulta tus respuestas, con el fin de analizar la información y diseñar los " +
    "programas de desarrollo. No las usamos para tomar ni recomendar decisiones laborales sobre ti.",
  ] },
  { titulo: "5. Con quién compartimos tus datos", bloques: [
    "No vendemos tus datos ni los transferimos a terceros sin tu consentimiento, salvo en los casos que permite el artículo 36 de la " +
    "Ley Federal de Protección de Datos Personales en Posesión de los Particulares. Si en el futuro necesitáramos hacer una " +
    "transferencia que requiera tu consentimiento, te lo pediremos antes.",
    "Para operar usamos proveedores de tecnología, como servicios de alojamiento, bases de datos, correo y mensajería, que tratan " +
    "los datos por nuestra cuenta. Sus servidores pueden estar fuera de México.",
  ] },
  { titulo: "6. Tus derechos ARCO y la revocación del consentimiento", bloques: [
    "Tienes derecho a acceder a tus datos, rectificarlos, cancelarlos u oponerte a su tratamiento (derechos ARCO). También puedes " +
    "revocar tu consentimiento o pedir que limitemos el uso o la divulgación de tus datos.",
    "Envía tu solicitud a contacto@wellpeak.com.mx o preséntala en nuestro domicilio, con lo siguiente:",
    { lista: [
      "Tu nombre y tu domicilio u otro medio para recibir la respuesta.",
      "Copia de un documento que acredite tu identidad o, en su caso, la de tu representante legal y su representación.",
      "El derecho que quieres ejercer y la descripción clara de los datos de que se trata.",
      "Cualquier elemento que ayude a localizar tus datos. Si pides una rectificación, indica el cambio y adjunta el documento que lo sustente.",
    ] },
    "Te comunicaremos nuestra respuesta en un máximo de 20 días hábiles a partir de que recibamos tu solicitud. Si procede, la haremos " +
    "efectiva dentro de los 15 días hábiles siguientes. Cada plazo puede ampliarse una sola vez, por un periodo igual, cuando el caso lo " +
    "justifique. El trámite es gratuito; solo podrían cobrarse los gastos de envío o de reproducción de copias.",
    "La cancelación o la revocación pueden no proceder cuando debamos conservar los datos por una obligación legal, y pueden implicar " +
    "que ya no podamos darte el servicio que depende de ellos.",
    "Si no estás conforme con la respuesta o no la recibes, puedes acudir a la Secretaría Anticorrupción y Buen Gobierno dentro de los " +
    "15 días hábiles siguientes a la respuesta o al vencimiento del plazo.",
  ] },
  { titulo: "7. Conservación y seguridad", bloques: [
    "Conservamos tus datos durante el tiempo necesario para cumplir las finalidades de este aviso y los plazos que marque la ley. " +
    "Después los bloqueamos y los eliminamos. Aplicamos medidas administrativas, técnicas y físicas para protegerlos contra pérdida, " +
    "alteración o acceso no autorizado.",
  ] },
  { titulo: "8. Cookies y tecnologías similares", bloques: [
    "El sitio no utiliza cookies de rastreo ni de publicidad. Para mostrar los tipos de letra carga fuentes de Google Fonts, por lo que " +
    "Google puede recibir datos técnicos de tu conexión, como la dirección IP. PULSE guarda en tu dispositivo información técnica para su " +
    "funcionamiento. Lo que escribes en la calculadora de turnos se queda en tu navegador y no se nos envía.",
    "Los enlaces a redes sociales y a WhatsApp te llevan a servicios de terceros, que tienen sus propios avisos de privacidad.",
  ] },
  { titulo: "9. Cambios a este aviso", bloques: [
    "Publicaremos cualquier cambio en wellpeak.com.mx/aviso-de-privacidad.html, con su fecha de actualización. Si cambian las finalidades " +
    "o los datos que tratamos, también te avisaremos por correo electrónico o dentro de PULSE y, cuando la ley lo exija, pediremos de nuevo " +
    "tu consentimiento.",
  ] },
];

export const AVISO_CONFIDENCIALIDAD =
  "Tus respuestas son confidenciales. Tu empresa sólo recibe resultados agrupados de áreas con 5 o más participantes; " +
  "nunca respuestas individuales. El equipo de WellPeak analiza la información y la usa únicamente para diseñar tu programa de desarrollo.";

export const MENSAJE_ESCUCHAMOS_DEFAULT =
  "Gracias por tu participación. Con las respuestas de tu área diseñamos tu programa de desarrollo; ya lo tienes disponible en «Mi ruta».";

export const TEXTO_BIENVENIDA =
  "PULSE es tu espacio para expresar cómo vives tu trabajo y para crecer con programas diseñados a partir de lo que tú y tu equipo nos cuenten.";

export const SOPORTE = "¿Necesitas ayuda? Escríbenos a soporte de WellPeak. Horario de atención: lunes a viernes de 9:00 a 18:00 h.";
