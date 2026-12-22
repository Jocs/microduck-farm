package farm

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"math/big"
	"time"
)

const Version = "0.1.0"
const Port = 47631
const Endpoint = "https://microduckfarm.dev/api/v1/"

type Identity struct {
	Key         string
	Admin       string
	Root        string
	Certificate string
	Private     string
}

func Random() string {
	var b [32]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
func Hash(s string) string      { return sum([]byte(s)) }
func sum(b []byte) string       { v := sha256.Sum256(b); return hex.EncodeToString(v[:]) }
func (i Identity) ID() string   { return Hash(i.Key)[:32] }
func (i Identity) Name() string { return i.ID() + ".duck.local" }
func (i Identity) TLS() (tls.Certificate, error) {
	return tls.X509KeyPair([]byte(i.Certificate), []byte(i.Private))
}
func (i Identity) Validate() error {
	if len(i.Key) != 64 || len(i.Admin) != 64 {
		return errors.New("invalid credentials")
	}
	cert, err := i.TLS()
	if err != nil {
		return err
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM([]byte(i.Root)) {
		return errors.New("missing root")
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		return err
	}
	_, err = leaf.Verify(x509.VerifyOptions{DNSName: i.Name(), Roots: roots})
	return err
}

// Per installation CA. Only the leaf private key survives provisioning.
func Generate() (Identity, error) {
	i := Identity{Key: Random(), Admin: Random()}
	pub, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return i, err
	}
	now := time.Now()
	ca := x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Farm " + i.ID()}, NotBefore: now.Add(-24 * time.Hour), NotAfter: now.AddDate(10, 0, 0), IsCA: true, BasicConstraintsValid: true, MaxPathLenZero: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature}
	body, err := x509.CreateCertificate(rand.Reader, &ca, &ca, pub, private)
	if err != nil {
		return i, err
	}
	i.Root = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: body}))
	server, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return i, err
	}
	leaf := x509.Certificate{SerialNumber: big.NewInt(2), DNSNames: []string{i.Name()}, NotBefore: ca.NotBefore, NotAfter: ca.NotAfter, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	body, err = x509.CreateCertificate(rand.Reader, &leaf, &ca, server, private)
	if err != nil {
		return i, err
	}
	i.Certificate = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: body}))
	raw, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return i, err
	}
	i.Private = string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: raw}))
	return i, i.Validate()
}
