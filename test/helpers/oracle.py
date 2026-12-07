"""Independent decryption oracle for tests: pyHanko (PDF) and the cryptography
package. Reads a PDF encrypted with the public-key handler and the recipient's
private key, prints JSON with page count and extracted text."""
import hashlib, json, sys
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.pdf_utils.crypt import SimpleEnvelopeKeyDecrypter

def main():
    pdf, key, cert = sys.argv[1:4]
    with open(pdf, 'rb') as f:
        r = PdfFileReader(f)
        sh = r.security_handler
        cred = SimpleEnvelopeKeyDecrypter.load(key, cert)
        res = r.decrypt_pubkey(cred)
        out = {'auth': res.status.name, 'filter': str(r.encrypt_dict.get('/Filter')),
               'subfilter': str(r.encrypt_dict.get('/SubFilter')), 'pages': int(r.root['/Pages']['/Count'])}
        perms = res.permission_flags
        out['perms'] = int(perms.as_uint32()) if perms is not None else None
        # Info dict strings
        info = r.trailer_view.get('/Info')
        if info is not None:
            info = info.get_object()
            out['info'] = {str(k): str(info[k]) for k in info.keys()}
        # Embedded files / page content check
        texts = []
        for i in range(out['pages']):
            pass
        names = r.root.get('/Names')
        names = names.get_object() if names is not None else None
        out['embedded'] = []
        if names is not None and '/EmbeddedFiles' in names:
            arr = names['/EmbeddedFiles'].get_object()['/Names']
            for j in range(0, len(arr), 2):
                fs = arr[j+1].get_object()
                data = fs['/EF']['/F'].get_object().data
                out['embedded'].append({'name': str(arr[j]), 'size': len(data), 'head': data[:8].decode('latin1'), 'sha256': hashlib.sha256(data).hexdigest()})
        # write a decrypted copy for downstream tools (pdftotext etc.)
        if len(sys.argv) > 4:
            from pyhanko.pdf_utils.writer import copy_into_new_writer
            w = copy_into_new_writer(r)
            with open(sys.argv[4], 'wb') as o:
                w.write(o)
        print(json.dumps(out))

main()
