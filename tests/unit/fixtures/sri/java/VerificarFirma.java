// Verificador independiente de la firma XAdES-BES del SRI, con la pila XMLDSig
// de Java (Apache Santuario dentro del JDK): la misma familia de librerías que
// usa el validador del SRI (MITyC sobre xmlsec de Apache).
//
// Uso: java VerificarFirma.java <comprobante-firmado.xml>
// Imprime "OK" y sale con 0 si TODO valida; si no, imprime el motivo y sale con 1.
//
// Comprueba:
//  1. SignatureValue y los digests de las tres referencias (core validation).
//  2. X509IssuerName: new X500Principal(texto).equals(cert.getIssuerX500Principal())
//     y que el texto sea igual a getName() (RFC 2253), como compara MITyC.
//  3. X509SerialNumber = serial del certificado (decimal).
//  4. CertDigest = SHA-1 del certificado.
//  5. RSAKeyValue = clave pública del certificado.
import javax.xml.crypto.dsig.*;
import javax.xml.crypto.dsig.dom.DOMValidateContext;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.security.auth.x500.X500Principal;
import java.io.*;
import java.math.BigInteger;
import java.security.MessageDigest;
import java.security.cert.*;
import java.security.interfaces.RSAPublicKey;
import java.util.Base64;
import org.w3c.dom.*;

public class VerificarFirma {
  static final String DS = "http://www.w3.org/2000/09/xmldsig#";
  static final String ETSI = "http://uri.etsi.org/01903/v1.3.2#";

  static void marcarIds(Element e) {
    if (e.hasAttribute("Id")) e.setIdAttribute("Id", true);
    if (e.hasAttribute("id")) e.setIdAttribute("id", true);
    for (Node n = e.getFirstChild(); n != null; n = n.getNextSibling())
      if (n instanceof Element) marcarIds((Element) n);
  }

  static String texto(Document d, String ns, String local) {
    NodeList l = d.getElementsByTagNameNS(ns, local);
    if (l.getLength() != 1) throw new RuntimeException("se esperaba 1 " + local + ", hay " + l.getLength());
    return l.item(0).getTextContent().trim();
  }

  public static void main(String[] args) throws Exception {
    DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
    f.setNamespaceAware(true);
    Document doc = f.newDocumentBuilder().parse(new File(args[0]));
    marcarIds(doc.getDocumentElement());
    NodeList sigs = doc.getElementsByTagNameNS(DS, "Signature");
    if (sigs.getLength() != 1) { System.out.println("FALLA: firmas=" + sigs.getLength()); System.exit(1); }

    byte[] der = Base64.getMimeDecoder().decode(texto(doc, DS, "X509Certificate"));
    X509Certificate cert = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(der));

    DOMValidateContext ctx = new DOMValidateContext(cert.getPublicKey(), sigs.item(0));
    ctx.setProperty("org.jcp.xml.dsig.secureValidation", Boolean.FALSE); // permite SHA-1 (lo exige el SRI)
    XMLSignatureFactory fac = XMLSignatureFactory.getInstance("DOM");
    XMLSignature sig = fac.unmarshalXMLSignature(ctx);
    boolean ok = sig.validate(ctx);
    StringBuilder err = new StringBuilder();
    if (!ok) {
      err.append("core=false sv=").append(sig.getSignatureValue().validate(ctx));
      for (Object o : sig.getSignedInfo().getReferences()) {
        Reference r = (Reference) o;
        err.append(" ref[").append(r.getURI()).append("]=").append(r.validate(ctx));
      }
    }
    String issuerXml = texto(doc, DS, "X509IssuerName");
    X500Principal real = cert.getIssuerX500Principal();
    if (!new X500Principal(issuerXml).equals(real)) err.append(" issuer!=X500Principal(").append(real.getName()).append(")");
    if (!issuerXml.equals(real.getName())) err.append(" issuerTexto!=getName()=").append(real.getName());
    if (!new BigInteger(texto(doc, DS, "X509SerialNumber")).equals(cert.getSerialNumber())) err.append(" serial");
    // DigestValue del CertDigest: el que está dentro de etsi:CertDigest
    Element cd = (Element) doc.getElementsByTagNameNS(ETSI, "CertDigest").item(0);
    String dig = cd.getElementsByTagNameNS(DS, "DigestValue").item(0).getTextContent().trim();
    String esperado = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest(cert.getEncoded()));
    if (!dig.equals(esperado)) err.append(" certDigest");
    RSAPublicKey pk = (RSAPublicKey) cert.getPublicKey();
    BigInteger mod = new BigInteger(1, Base64.getMimeDecoder().decode(texto(doc, DS, "Modulus")));
    BigInteger exp = new BigInteger(1, Base64.getMimeDecoder().decode(texto(doc, DS, "Exponent")));
    if (!mod.equals(pk.getModulus()) || !exp.equals(pk.getPublicExponent())) err.append(" rsaKeyValue");
    if (err.length() > 0) { System.out.println("FALLA:" + err); System.exit(1); }
    System.out.println("OK");
  }
}
